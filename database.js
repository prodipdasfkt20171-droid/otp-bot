const { Client } = require('pg');

class DatabaseManager {
  constructor() {
    this.client = null;
    this.isConnected = false;
    this.connectionAttempts = 0;
    this.maxConnectionAttempts = 3;
    this.connect();
  }

  async cleanupExpiredOrders() {
    await this.ensureConnection();
    try {
      const result = await this.client.query(
        'DELETE FROM active_orders WHERE expires_at < NOW()'
      );
      
      if (result.rowCount > 0) {
        console.log(`🧹 Cleaned up ${result.rowCount} expired orders`);
      }
      
      return result.rowCount;
    } catch (error) {
      console.error('Error cleaning up expired orders:', error.message);
      return 0;
    }
  }

  async getTopupRequestByUTR(utr) {
    await this.ensureConnection();
    const result = await this.client.query(
      'SELECT * FROM topup_requests WHERE utr = $1',
      [utr]
    );
    return result.rows[0] || null;
  }

  async connect() {
    if (this.isConnected || this.connectionAttempts >= this.maxConnectionAttempts) return;
    
    this.connectionAttempts++;
    
    try {
      const connectionString = process.env.DATABASE_URL;
      
      if (!connectionString) {
        throw new Error('DATABASE_URL environment variable is required');
      }

      console.log(`🔄 Connecting to PostgreSQL database (Attempt ${this.connectionAttempts})...`);
      
      this.client = new Client({
        connectionString: connectionString,
        ssl: {
          rejectUnauthorized: false
        },
        connectionTimeoutMillis: 5000,
        idle_in_transaction_session_timeout: 10000,
        keepAlive: true
      });

      this.client.on('error', (err) => {
        console.error('❌ PostgreSQL client error:', err.message);
        this.isConnected = false;
      });

      this.client.on('end', () => {
        console.log('🔌 PostgreSQL connection ended');
        this.isConnected = false;
      });

      await this.client.connect();
      this.isConnected = true;
      this.connectionAttempts = 0;
      
      console.log('✅ Connected to PostgreSQL database successfully!');
      
      await this.initDatabase();
      
    } catch (error) {
      console.error(`❌ Database connection error (Attempt ${this.connectionAttempts}):`, error.message);
      this.isConnected = false;
      
      if (this.connectionAttempts < this.maxConnectionAttempts) {
        console.log(`🔄 Retrying connection in 10 seconds...`);
        setTimeout(() => this.connect(), 10000);
      } else {
        console.error('❌ Max connection attempts reached. Please check your database configuration.');
      }
    }
  }

  // database.js में सुधार
async ensureConnection() {
  if (this.isConnected) {
    try {
      // Quick connection test
      await this.client.query('SELECT 1 as connection_test');
      return;
    } catch (error) {
      this.isConnected = false;
    }
  }
  
  // Reconnect with timeout
  await this.connectWithTimeout();
}

async connectWithTimeout() {
  const timeoutPromise = new Promise((_, reject) => 
    setTimeout(() => reject(new Error('Connection timeout')), 5000)
  );
  
  await Promise.race([this.connect(), timeoutPromise]);
}

  getCurrentMonthYear() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  async initDatabase() {
    const queries = [
      `CREATE TABLE IF NOT EXISTS users (
        user_id BIGINT PRIMARY KEY,
        balance DECIMAL(15,2) DEFAULT 0,
        joined_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        channel_joined BOOLEAN DEFAULT FALSE,
        terms_accepted BOOLEAN DEFAULT FALSE,
        last_checked TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        total_orders INTEGER DEFAULT 0,
        first_name TEXT,
        username TEXT
      )`,

      `CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        service TEXT,
        phone TEXT,
        price DECIMAL(10,2),
        order_id TEXT,
        activation_id TEXT,
        status TEXT,
        order_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        otp_code TEXT DEFAULT NULL,
        server_used TEXT,
        original_price DECIMAL(10,2),
        discount_applied DECIMAL(10,2) DEFAULT 0
      )`,

      `CREATE TABLE IF NOT EXISTS active_orders (
        order_id TEXT PRIMARY KEY,
        activation_id TEXT,
        user_id BIGINT,
        phone TEXT,
        product TEXT,
        expires_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        server_used TEXT
      )`,

      `CREATE TABLE IF NOT EXISTS topup_requests (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        amount DECIMAL(10,2),
        utr TEXT UNIQUE,
        status TEXT,
        request_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      
      `CREATE TABLE IF NOT EXISTS admin_logs (
        id SERIAL PRIMARY KEY,
        admin_id BIGINT,
        action TEXT,
        target_user_id BIGINT,
        details TEXT,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,

      `CREATE TABLE IF NOT EXISTS monthly_deposits (
        user_id BIGINT,
        month_year TEXT,
        total_deposit DECIMAL(15,2) DEFAULT 0,
        PRIMARY KEY (user_id, month_year)
      )`,

      `CREATE TABLE IF NOT EXISTS banned_users (
      user_id BIGINT PRIMARY KEY,
      reason TEXT,
      banned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,

    `CREATE TABLE IF NOT EXISTS security_logs (
      id SERIAL PRIMARY KEY,
      user_id BIGINT,
      action TEXT,
      details TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`
    ];

    try {
      console.log('🔄 Creating PostgreSQL tables...');
      for (let i = 0; i < queries.length; i++) {
        try {
          await this.client.query(queries[i]);
          console.log(`✅ Table ${i + 1} created successfully`);
        } catch (tableError) {
          console.log(`ℹ️ Table ${i + 1} might already exist:`, tableError.message);
        }
      }
      console.log('✅ Database initialization completed successfully');
    } catch (error) {
      console.error('❌ Error during database initialization:', error.message);
    }
  }

  async getUser(userId) {
    await this.ensureConnection();
    const result = await this.client.query(
      'SELECT * FROM users WHERE user_id = $1',
      [userId]
    );

    if (result.rows.length === 0) {
      const joinDate = new Date().toISOString();
      await this.client.query(
        `INSERT INTO users (user_id, balance, joined_date, channel_joined, terms_accepted, last_checked, total_orders) 
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [userId, 0, joinDate, false, false, joinDate, 0]
      );
      
      return {
        user_id: userId,
        balance: 0,
        joined_date: joinDate,
        channel_joined: false,
        terms_accepted: false,
        last_checked: joinDate,
        total_orders: 0
      };
    }

    const user = result.rows[0];
  
    return {
      ...user,
      balance: parseFloat(user.balance) || 0
    };
  }
  
  async isUserRegistered(userId) {
    try {
        await this.ensureConnection();
        console.log(`🔍 Checking if user ${userId} is registered...`);
        
        const result = await this.client.query(
            'SELECT user_id FROM users WHERE user_id = $1',
            [userId]
        );
        
        const isRegistered = result.rows.length > 0;
        console.log(`✅ User ${userId} registered: ${isRegistered}`);
        return isRegistered;
        
    } catch (error) {
        console.error('❌ User check error:', error.message);
        return false;
    }
}

  async debugUserBalance(userId) {
    await this.ensureConnection();
    
    const result = await this.client.query(
      'SELECT user_id, balance, first_name FROM users WHERE user_id = $1',
      [userId]
    );
    
    if (result.rows.length > 0) {
      const user = result.rows[0];
      console.log(`🔍 DEBUG User ${userId}:`, {
        user_id: user.user_id,
        balance: user.balance,
        balance_type: typeof user.balance,
        first_name: user.first_name
      });
      return user;
    } else {
      console.log(`🔍 DEBUG User ${userId}: NOT FOUND`);
      return null;
    }
  }

  async updateUserProfile(userId, firstName, username) {
    await this.ensureConnection();
    await this.client.query(
      'UPDATE users SET first_name = $1, username = $2 WHERE user_id = $3',
      [firstName, username, userId]
    );
  }
  

  async updateBalance(userId, amount) {
    await this.ensureConnection();
    console.log(`💰 Updating balance: User ${userId}, Amount: ${amount}`);
    
    const currentResult = await this.client.query(
      'SELECT balance FROM users WHERE user_id = $1',
      [userId]
    );

    if (currentResult.rows.length === 0) {
      throw new Error('User not found');
    }

    const currentBalance = parseFloat(currentResult.rows[0].balance);
    console.log(`📊 Current balance: ${currentBalance}, Adding: ${amount}`);
    
    const result = await this.client.query(
      'UPDATE users SET balance = balance + $1 WHERE user_id = $2',
      [amount, userId]
    );

    if (result.rowCount === 0) {
      throw new Error('User not found');
    }

    const updatedResult = await this.client.query(
      'SELECT balance FROM users WHERE user_id = $1',
      [userId]
    );
    
    const newBalance = parseFloat(updatedResult.rows[0].balance);
    console.log(`✅ Balance updated successfully. New balance: ${newBalance}`);
  }

  async updateMonthlyDeposit(userId, amount) {
    await this.ensureConnection();
    const currentMonth = this.getCurrentMonthYear();
    
    await this.client.query(
      `INSERT INTO monthly_deposits (user_id, month_year, total_deposit) 
       VALUES ($1, $2, $3) 
       ON CONFLICT (user_id, month_year) 
       DO UPDATE SET total_deposit = monthly_deposits.total_deposit + $4`,
      [userId, currentMonth, amount, amount]
    );
  }

  async setMonthlyDeposit(userId, amount) {
    await this.ensureConnection();
    const currentMonth = this.getCurrentMonthYear();
    
    await this.client.query(
      `INSERT INTO monthly_deposits (user_id, month_year, total_deposit) 
       VALUES ($1, $2, $3) 
       ON CONFLICT (user_id, month_year) 
       DO UPDATE SET total_deposit = $4`,
      [userId, currentMonth, amount, amount]
    );
  }

  async resetMonthlyDeposit(userId) {
    await this.ensureConnection();
    const currentMonth = this.getCurrentMonthYear();
    
    await this.client.query(
      'UPDATE monthly_deposits SET total_deposit = 0 WHERE user_id = $1 AND month_year = $2',
      [userId, currentMonth]
    );
  }

  async getMonthlyDeposit(userId) {
    await this.ensureConnection();
    const currentMonth = this.getCurrentMonthYear();
    
    const result = await this.client.query(
      'SELECT total_deposit FROM monthly_deposits WHERE user_id = $1 AND month_year = $2',
      [userId, currentMonth]
    );
    
    return result.rows[0] ? parseFloat(result.rows[0].total_deposit) : 0;
  }

  async getTopDepositors(limit, offset) {
    await this.ensureConnection();
    const currentMonth = this.getCurrentMonthYear();
    
    const result = await this.client.query(
      `SELECT u.user_id, u.first_name, u.username, md.total_deposit
       FROM monthly_deposits md
       JOIN users u ON u.user_id = md.user_id
       WHERE md.month_year = $1
       ORDER BY md.total_deposit DESC
       LIMIT $2 OFFSET $3`,
      [currentMonth, limit, offset]
    );
    
    const totalResult = await this.client.query(
      'SELECT COUNT(*) as count FROM monthly_deposits WHERE month_year = $1',
      [currentMonth]
    );
    
    return { users: result.rows, total: parseInt(totalResult.rows[0].count) };
  }

  async getAllDepositors(limit, offset) {
    await this.ensureConnection();
    const currentMonth = this.getCurrentMonthYear();
    
    const result = await this.client.query(
      `SELECT u.user_id, u.first_name, u.username, md.total_deposit
       FROM monthly_deposits md
       JOIN users u ON u.user_id = md.user_id
       WHERE md.month_year = $1
       ORDER BY u.user_id
       LIMIT $2 OFFSET $3`,
      [currentMonth, limit, offset]
    );
    
    const totalResult = await this.client.query(
      'SELECT COUNT(*) as count FROM monthly_deposits WHERE month_year = $1',
      [currentMonth]
    );
    
    return { users: result.rows, total: parseInt(totalResult.rows[0].count) };
  }

  async getDiscountedUsers(minDeposit, limit, offset) {
    await this.ensureConnection();
    const currentMonth = this.getCurrentMonthYear();
    
    const result = await this.client.query(
      `SELECT u.user_id, u.first_name, u.username, md.total_deposit
       FROM monthly_deposits md
       JOIN users u ON u.user_id = md.user_id
       WHERE md.month_year = $1 AND md.total_deposit >= $2
       ORDER BY md.total_deposit DESC
       LIMIT $3 OFFSET $4`,
      [currentMonth, minDeposit, limit, offset]
    );
    
    const totalResult = await this.client.query(
      'SELECT COUNT(*) as count FROM monthly_deposits WHERE month_year = $1 AND total_deposit >= $2',
      [currentMonth, minDeposit]
    );
    
    return { users: result.rows, total: parseInt(totalResult.rows[0].count) };
  }

  async incrementOrderCount(userId) {
    await this.ensureConnection();
    await this.client.query(
      'UPDATE users SET total_orders = total_orders + 1 WHERE user_id = $1',
      [userId]
    );
  }

  async getTotalUsers() {
    await this.ensureConnection();
    const result = await this.client.query('SELECT COUNT(*) as count FROM users');
    return parseInt(result.rows[0].count);
  }

  async getTotalOrders() {
    await this.ensureConnection();
    const result = await this.client.query('SELECT COUNT(*) as count FROM orders');
    return parseInt(result.rows[0].count);
  }

  async getTotalRevenue() {
    await this.ensureConnection();
    const result = await this.client.query(
      'SELECT SUM(price) as total FROM orders WHERE status = $1',
      ['completed']
    );
    return result.rows[0].total ? parseFloat(result.rows[0].total) : 0;
  }

  async getAllUsers(limit = 10000) {
    await this.ensureConnection();
    const result = await this.client.query(
      'SELECT user_id, first_name, username, balance, total_orders, joined_date FROM users ORDER BY joined_date DESC LIMIT $1',
      [limit]
    );
    
    return result.rows.map(user => ({
      ...user,
      balance: parseFloat(user.balance) || 0
    }));
  }

  async searchUsers(searchQuery) {
  await this.ensureConnection();
  const searchTerm = '%' + searchQuery + '%';
  const currentMonth = this.getCurrentMonthYear();
  
  try {
    console.log(`🔍 Database searching for: "${searchQuery}"`);
    
    const result = await this.client.query(
      `SELECT 
        u.user_id, 
        u.first_name, 
        u.username, 
        u.balance,
        u.total_orders,
        -- Total Recharge (All time deposits)
        (SELECT COALESCE(SUM(amount), 0) FROM topup_requests WHERE user_id = u.user_id AND status = 'approved') as total_recharge,
        -- Monthly Deposit
        COALESCE(md.total_deposit, 0) as monthly_deposit,
        -- Total Spent (Only completed orders)
        (SELECT COALESCE(SUM(price), 0) FROM orders WHERE user_id = u.user_id AND status = 'completed') as total_spent,
        -- Monthly Spent (Only completed orders in current month)
        (SELECT COALESCE(SUM(price), 0) FROM orders WHERE user_id = u.user_id AND status = 'completed'
         AND EXTRACT(YEAR FROM order_time) = EXTRACT(YEAR FROM CURRENT_DATE) 
         AND EXTRACT(MONTH FROM order_time) = EXTRACT(MONTH FROM CURRENT_DATE)) as monthly_spent
      FROM users u
      LEFT JOIN monthly_deposits md ON u.user_id = md.user_id AND md.month_year = $2
      WHERE u.user_id::text LIKE $1 OR u.first_name ILIKE $1 OR u.username ILIKE $1
      ORDER BY u.user_id
      LIMIT 20`,
      [searchTerm, currentMonth]
    );
    
    console.log(`✅ Found ${result.rows.length} users in database`);
    
    // Debug: Check if data is coming properly
    if (result.rows.length > 0) {
      console.log('📊 Sample user data:', result.rows[0]);
    }
    
    return result.rows;
    
  } catch (error) {
    console.error('❌ Search users error:', error);
    return [];
  }
}

async cancelOrder(orderId) {
  await this.ensureConnection();
  await this.client.query(
    'UPDATE orders SET status = $1 WHERE order_id = $2',
    ['cancelled', orderId]
  );
}

  async checkUserDepositCondition(userId, minDeposit = 0) {
    try {
      await this.ensureConnection();
      const monthlyDeposit = await this.getMonthlyDeposit(userId);
      return monthlyDeposit >= minDeposit;
    } catch (error) {
      console.error('Deposit condition check error:', error.message);
      return false;
    }
  }

  async setChannelJoined(userId) {
    await this.ensureConnection();
    const now = new Date().toISOString();
    await this.client.query(
      'UPDATE users SET channel_joined = true, last_checked = $1 WHERE user_id = $2',
      [now, userId]
    );
  }

  async setChannelLeft(userId) {
    await this.ensureConnection();
    await this.client.query(
      'UPDATE users SET channel_joined = false WHERE user_id = $1',
      [userId]
    );
  }

  async setTermsAccepted(userId) {
    await this.ensureConnection();
    await this.client.query(
      'UPDATE users SET terms_accepted = true WHERE user_id = $1',
      [userId]
    );
  }

  async updateLastChecked(userId) {
    await this.ensureConnection();
    const now = new Date().toISOString();
    await this.client.query(
      'UPDATE users SET last_checked = $1 WHERE user_id = $2',
      [now, userId]
    );
  }

  async getUsersForVerification() {
    await this.ensureConnection();
    const result = await this.client.query('SELECT user_id FROM users WHERE channel_joined = true');
    return result.rows.map(row => row.user_id);
  }

  async addOrder(orderData) {
    await this.ensureConnection();
    const { user_id, service, phone, price, order_id, activation_id, status, server_used, original_price, discount_applied } = orderData;

    const result = await this.client.query(
      `INSERT INTO orders (user_id, service, phone, price, order_id, activation_id, status, server_used, original_price, discount_applied)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [user_id, service, phone, price, order_id, activation_id, status, server_used || '', original_price || price, discount_applied || 0]
    );

    await this.incrementOrderCount(user_id);
    return result.rows[0].id;
  }

  async addActiveOrder(orderData) {
    await this.ensureConnection();
    const { order_id, activation_id, user_id, phone, product, expires_at, server_used } = orderData;
    
    await this.client.query(
      `INSERT INTO active_orders (order_id, activation_id, user_id, phone, product, expires_at, server_used)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (order_id) 
       DO UPDATE SET activation_id = $2, phone = $4, expires_at = $6, server_used = $7`,
      [order_id, activation_id, user_id, phone, product, expires_at, server_used || '']
    );
  }

  async removeActiveOrder(orderId) {
    await this.ensureConnection();
    await this.client.query('DELETE FROM active_orders WHERE order_id = $1', [orderId]);
  }

  async getActiveOrders(userId) {
    await this.ensureConnection();
    const result = await this.client.query('SELECT * FROM active_orders WHERE user_id = $1', [userId]);
    return result.rows;
  }

  async getUserOrders(userId) {
    await this.ensureConnection();
    const result = await this.client.query(
      `SELECT order_id, service, phone, price, status, order_time, otp_code, server_used, original_price, discount_applied
       FROM orders WHERE user_id = $1 ORDER BY order_time DESC LIMIT 10`,
      [userId]
    );

    return result.rows.map(order => ({
      ...order,
      price: parseFloat(order.price) || 0,
      original_price: parseFloat(order.original_price) || 0,
      discount_applied: parseFloat(order.discount_applied) || 0
    }));
  }

  async updateOrderOTP(orderId, otpCode) {
    await this.ensureConnection();
    await this.client.query(
      'UPDATE orders SET otp_code = $1, status = $2 WHERE order_id = $3',
      [otpCode, 'completed', orderId]
    );
  }

  async cancelOrder(orderId) {
    await this.ensureConnection();
    await this.client.query(
      'UPDATE orders SET status = $1 WHERE order_id = $2',
      ['cancelled', orderId]
    );
  }

  async logTopupRequest(userId, amount, utr, status) {
    await this.ensureConnection();
    const result = await this.client.query(
      `INSERT INTO topup_requests (user_id, amount, utr, status)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [userId, amount, utr, status]
    );
    
    return result.rows[0].id;
  }

  async updateTopupStatus(requestId, status) {
    await this.ensureConnection();
    await this.client.query(
      'UPDATE topup_requests SET status = $1 WHERE id = $2',
      [status, requestId]
    );
  }

  async getTopupRequestInfo(requestId) {
    await this.ensureConnection();
    const result = await this.client.query(
      'SELECT user_id, amount, utr, status FROM topup_requests WHERE id = $1',
      [requestId]
    );
    
    return result.rows[0] || null;
  }

  async checkDuplicateUTR(utr) {
    await this.ensureConnection();
    const result = await this.client.query('SELECT id FROM topup_requests WHERE utr = $1', [utr]);
    return result.rows.length > 0;
  }

  async getUserDepositHistoryPaginated(userId, limit = 5, offset = 0) {
  await this.ensureConnection();
  

  const countResult = await this.client.query(
    `SELECT COUNT(*) as total 
     FROM topup_requests 
     WHERE user_id = $1 AND status = 'approved'`,
    [userId]
  );
  

  const result = await this.client.query(
    `SELECT id, amount, utr, status, request_time
     FROM topup_requests 
     WHERE user_id = $1 AND status = 'approved'
     ORDER BY request_time DESC 
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );
  
  return {
    deposits: result.rows,
    total: parseInt(countResult.rows[0].total),
    limit: limit,
    offset: offset
  };
}

  async checkBalanceManipulation(userId) {
  await this.ensureConnection();
  

  const userStats = await this.client.query(
    `SELECT 
      u.balance as current_balance,
      -- Total Deposit: Only approved topups
      (SELECT COALESCE(SUM(amount), 0) FROM topup_requests WHERE user_id = u.user_id AND status = 'approved') as total_deposit,
      -- Total Spent: Only completed orders
      (SELECT COALESCE(SUM(price), 0) FROM orders WHERE user_id = u.user_id AND status = 'completed') as total_spent
    FROM users u WHERE u.user_id = $1`,
    [userId]
  );
  
  if (userStats.rows.length === 0) return { valid: true };
  
  const stats = userStats.rows[0];
  
  const currentBalance = parseFloat(stats.current_balance) || 0;
  const totalDeposit = parseFloat(stats.total_deposit) || 0;
  const totalSpent = parseFloat(stats.total_spent) || 0;
  

  const expectedMinDeposit = currentBalance + totalSpent;
  const isValid = totalDeposit >= expectedMinDeposit;
  const discrepancy = Math.max(0, expectedMinDeposit - totalDeposit);
  

  console.log(`🔍 SIMPLIFIED Security Check User ${userId}:`, {
    currentBalance: currentBalance,
    totalDeposit: totalDeposit,
    totalSpent: totalSpent,
    expectedMinDeposit: expectedMinDeposit,
    isValid: isValid,
    discrepancy: discrepancy
  });
  
  return {
    valid: isValid,
    expectedMinDeposit: expectedMinDeposit,
    actualDeposit: totalDeposit,
    discrepancy: discrepancy,
    stats: {
      currentBalance: currentBalance,
      totalDeposit: totalDeposit,
      totalSpent: totalSpent
    }
  };
}

async banUser(userId, reason) {
  await this.ensureConnection();
  await this.client.query(
    'INSERT INTO banned_users (user_id, reason, banned_at) VALUES ($1, $2, CURRENT_TIMESTAMP) ON CONFLICT (user_id) DO UPDATE SET reason = $2, banned_at = CURRENT_TIMESTAMP',
    [userId, reason]
  );
}

async isUserBanned(userId) {
  await this.ensureConnection();
  const result = await this.client.query(
    'SELECT * FROM banned_users WHERE user_id = $1',
    [userId]
  );
  return result.rows.length > 0;
}

async getBannedUser(userId) {
  await this.ensureConnection();
  const result = await this.client.query(
    'SELECT * FROM banned_users WHERE user_id = $1',
    [userId]
  );
  return result.rows[0] || null;
}

async getSecurityLogs(limit = 50) {
  await this.ensureConnection();
  const result = await this.client.query(
    `SELECT sl.*, u.first_name, u.username 
     FROM security_logs sl 
     LEFT JOIN users u ON sl.user_id = u.user_id 
     ORDER BY sl.created_at DESC 
     LIMIT $1`,
    [limit]
  );
  return result.rows;
}

async getBannedUsers() {
  await this.ensureConnection();
  const result = await this.client.query(
    `SELECT bu.*, u.first_name, u.username 
     FROM banned_users bu 
     LEFT JOIN users u ON bu.user_id = u.user_id 
     ORDER BY bu.banned_at DESC`
  );
  return result.rows;
}
  

  async close() {
    if (this.client) {
      await this.client.end();
      this.isConnected = false;
      console.log('🔌 Database connection closed');
    }
  }
}

module.exports = DatabaseManager;