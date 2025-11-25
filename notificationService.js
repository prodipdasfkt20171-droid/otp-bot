const TelegramBot = require('node-telegram-bot-api');
const config = require('./config');

class NotificationService {
  constructor() {
    this.bot = new TelegramBot(config.NOTIFICATION_BOT_TOKEN);
    this.chatId = config.NOTIFICATION_CHAT_ID;
    this.adminChatId = config.ADMIN_ID;
  }

  async sendNotification(message) {
    try {
      await this.bot.sendMessage(this.chatId, message, {
        parse_mode: 'HTML',
        disable_web_page_preview: true
      });
    } catch (error) {
      console.error('Notification error:', error.message);
    }
  }
  
  async sendAdminNotification(message) {
    try {
      if (!this.botToken || !this.adminChatId) {
        console.log('❌ Notification credentials missing');
        return;
      }
      
      await this.bot.sendMessage(this.adminChatId, message, {
        parse_mode: 'HTML'
      });
      console.log('✅ Admin notification sent');
    } catch (error) {
      console.error('❌ Admin notification error:', error.message);
    }
  }

  // ✅ UPDATE securityAlert METHOD TO USE CORRECT METHOD NAME
  async securityAlert(userId, reason) {
    try {
      const alertMessage = `
🚨 <b>SECURITY ALERT</b>

🆔 <b>User ID:</b> <code>${userId}</code>
📝 <b>Reason:</b> ${reason}
⏰ <b>Time:</b> ${new Date().toLocaleString()}

🔒 <b>User has been auto-banned!</b>
      `.trim();

      await this.sendAdminNotification(alertMessage);
      console.log('✅ Security alert sent to admin');
    } catch (error) {
      console.error('❌ Security alert error:', error);
    }
  }


  async userRegistered(userId, firstName, username) {
    try {
      const message = `
🆕 <b>New User Registered</b>

👤 <b>Name:</b> ${firstName || 'Unknown'}
🆔 <b>User ID:</b> <code>${userId}</code>
📱 <b>Username:</b> ${username ? '@' + username : 'N/A'}
      `.trim();

      await this.sendNotification(message);
    } catch (error) {
      console.error('User registration notification error:', error.message);
    }
  }

  async depositRequested(userData) {
    try {
      const { user_id, amount, utr, depositId } = userData;
      
      const message = `
🆕 <b>New Deposit Request</b>

👤 <b>User ID:</b> <code>${user_id}</code>
💳 <b>Amount:</b> ₹${amount}
🔢 <b>UTR:</b> <code>${utr}</code>
🏷️ <b>Deposit ID:</b> <code>${depositId}</code>

⏳ <b>Status:</b> Pending approval
      `.trim();

      await this.sendNotification(message);
    } catch (error) {
      console.error('Deposit request notification error:', error.message);
    }
  }

  async depositApproved(userData, newBalance) {
    try {
      const { user_id, amount, utr } = userData;
      
      const message = `
✅ <b>Deposit Approved</b>

👤 <b>User ID:</b> <code>${user_id}</code>
💳 <b>Amount:</b> ₹${amount}
🔢 <b>UTR:</b> <code>${utr}</code>
💰 <b>New Balance:</b> ₹${newBalance}

✅ <b>Status:</b> Approved & Credited
      `.trim();

      await this.sendNotification(message);
    } catch (error) {
      console.error('Deposit approval notification error:', error.message);
    }
  }

  async depositRejected(userData) {
    try {
      const { user_id, amount, utr } = userData;
      
      const message = `
❌ <b>Deposit Rejected</b>

👤 <b>User ID:</b> <code>${user_id}</code>
💳 <b>Amount:</b> ₹${amount}
🔢 <b>UTR:</b> <code>${utr}</code>

❌ <b>Status:</b> Rejected
      `.trim();

      await this.sendNotification(message);
    } catch (error) {
      console.error('Deposit rejection notification error:', error.message);
    }
  }

  async orderPlaced(orderData) {
    try {
      const { user_id, service, phone, price, order_id, original_price, discount_applied } = orderData;
      
      let message = `
🛒 <b>New Order Placed</b>

👤 <b>User ID:</b> <code>${user_id}</code>
📱 <b>Service:</b> ${service}
📞 <b>Number:</b> <code>${phone}</code>
💰 <b>Price:</b> ₹${price}`;

      if (discount_applied > 0) {
        message += `\n💸 <b>Original:</b> ₹${original_price}`;
        message += `\n🎁 <b>Discount:</b> ₹${discount_applied}`;
      }

      message += `\n🆔 <b>Order ID:</b> ${order_id}`;

      await this.sendNotification(message.trim());
    } catch (error) {
      console.error('Order placed notification error:', error.message);
    }
  }

  async otpReceived(orderData, otpCode) {
    try {
      const { user_id, service, phone, order_id } = orderData;
      
      const message = `
✅ <b>OTP Received</b>

👤 <b>User ID:</b> <code>${user_id}</code>
📱 <b>Service:</b> ${service}
📞 <b>Number:</b> <code>${phone}</code>
🔐 <b>OTP:</b> <code>${otpCode}</code>
🆔 <b>Order ID:</b> ${order_id}
      `.trim();

      await this.sendNotification(message);
    } catch (error) {
      console.error('OTP received notification error:', error.message);
    }
  }

  async orderCancelled(orderData, reason) {
    try {
      const { user_id, service, phone, price, order_id } = orderData;
      
      const message = `
❌ <b>Order Cancelled</b>

👤 <b>User ID:</b> <code>${user_id}</code>
📱 <b>Service:</b> ${service}
📞 <b>Number:</b> <code>${phone}</code>
💰 <b>Refunded:</b> ₹${price}
🆔 <b>Order ID:</b> ${order_id}
📝 <b>Reason:</b> ${reason}
      `.trim();

      await this.sendNotification(message);
    } catch (error) {
      console.error('Order cancelled notification error:', error.message);
    }
  }

  async balanceTransferred(fromUserId, toUserId, amount, note) {
    try {
      const message = `
🔄 <b>Balance Transfer</b>

👤 <b>From User:</b> <code>${fromUserId}</code>
👤 <b>To User:</b> <code>${toUserId}</code>
💰 <b>Amount:</b> ₹${amount}
📝 <b>Note:</b> ${note || 'N/A'}
      `.trim();

      await this.sendNotification(message);
    } catch (error) {
      console.error('Balance transfer notification error:', error.message);
    }
  }

  async newNumberRequested(orderData, newNumber) {
    try {
      const { user_id, service, order_id } = orderData;
      
      const message = `
🔄 <b>New Number Requested</b>

👤 <b>User ID:</b> <code>${user_id}</code>
📱 <b>Service:</b> ${service}
📞 <b>New Number:</b> <code>${newNumber}</code>
🆔 <b>Order ID:</b> ${order_id}
      `.trim();

      await this.sendNotification(message);
    } catch (error) {
      console.error('New number notification error:', error.message);
    }
  }

  // NEW METHOD - Auto Payment Created
  async autoPaymentCreated(orderData) {
    try {
      const { user_id, amount, order_id } = orderData;
      
      const message = `
🆕 <b>Auto-Payment Created</b>

👤 <b>User ID:</b> <code>${user_id}</code>
💳 <b>Amount:</b> ₹${amount}
🆔 <b>Order ID:</b> <code>${order_id}</code>
⚡ <b>Method:</b> Paytm (Auto-verify)

⏳ <b>Status:</b> Waiting for payment...
      `.trim();

      await this.sendNotification(message);
    } catch (error) {
      console.error('Auto-payment created notification error:', error.message);
    }
  }
}

module.exports = NotificationService;