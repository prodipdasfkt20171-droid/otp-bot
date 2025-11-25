const TelegramBot = require('node-telegram-bot-api');
const config = require('./config');
const DatabaseManager = require('./database');
const UniversalAPIService = require('./universalAPIService');
const PaymentService = require('./paymentService');
const NotificationService = require('./notificationService');
const PaytmGatewayService = require('./paytmGateway_simple');


class OTPBot {
  constructor() {
    this.bot = new TelegramBot(config.BOT_TOKEN, {
      polling: true,
      request: {
        timeout: 30000,
        agentOptions: {
          keepAlive: true,
          keepAliveMsecs: 10000
        }
      }
    });
    this.paytmGateway = new PaytmGatewayService();

    this.db = new DatabaseManager();
    this.universalAPI = new UniversalAPIService();
    this.payment = new PaymentService();
    this.notifier = new NotificationService();
    this.userStates = new Map();
    this.activeJobs = new Map();
    this.channelCheckInterval = null;
    this.userSessions = new Map();
    this.securityEnabled = true;
    this.setupHandlers();

    console.log('🛡️ Fire OTP bot with Security Started Successfully!');
  }

  saveUserSession(userId, sessionData) {
    this.userSessions.set(userId, {
      ...sessionData,
      timestamp: Date.now()
    });
  }

  getUserSession(userId) {
    const session = this.userSessions.get(userId);
    if (session && (Date.now() - session.timestamp) < 60 * 60 * 1000) {
      return session;
    }
    return null;
  }

  clearUserSession(userId) {
    this.userSessions.delete(userId);
  }

  setupHandlers() {
    this.bot.onText(/\/start(?:\s+(.+))?/, (msg, match) => this.handleStart(msg, match));
    this.bot.onText(/\/balance/, (msg) => this.handleBalance(msg));
    this.bot.onText(/\/addmoney/, (msg) => this.handleAddMoney(msg));
    this.bot.onText(/\/search(.+)?/, (msg, match) => this.handleSearchCommand(msg, match[1]?.trim()));
    this.bot.onText(/\/admin/, (msg) => this.handleAdminCommand(msg));
    this.bot.onText(/\/broadcast/, (msg) => this.handleBroadcastCommand(msg));

    Object.keys(config.SERVICES).forEach(serviceId => {
      const command = config.SERVICES[serviceId].command.slice(1);
      this.bot.onText(new RegExp(`\\/${command}`), (msg) => this.handleServiceCommand(msg, serviceId));
    });

    this.bot.onText(/\/start quick_(.+)_(\d+)/, async (msg, match) => {
      const chatId = msg.chat.id;
      const userId = msg.from.id;
      const serviceId = match[1];
      const serverIndex = match[2];
      
      console.log(`🔄 Quick buy requested: ${serviceId}, Server: ${serverIndex}`);
      
      await this.handleServiceCommand(msg, serviceId);
    });

    this.bot.on('callback_query', (query) => this.handleCallbackQuery(query));
    this.bot.on('message', (msg) => this.handleMessage(msg));
  }


  async checkChannelMembership(userId) {
    try {
      const member = await this.bot.getChatMember(config.CHANNEL_ID, userId);
      await this.db.updateLastChecked(userId);
      return ['member', 'administrator', 'creator'].includes(member.status);
    } catch (error) {
      return false;
    }
  }

  setUserState(userId, state, data = {}) { this.userStates.set(userId, { state, data, timestamp: Date.now() }); }
  getUserState(userId) { return this.userStates.get(userId); }
  clearUserState(userId) { this.userStates.delete(userId); }
  setUserPagination(userId, page, data = {}) { this.userStates.set(userId, { state: 'browsing', page, data }); }

  getMainKeyboard() {
    return {
      keyboard: [
        [{ text: '✅ Buy OTP' }, { text: '💳 Add Money' }],
        [{ text: 'ℹ️ Help' }]
      ],
      resize_keyboard: true
    };
}

  getCancelKeyboard() { return { keyboard: [[{ text: 'Back 🔄' }]], resize_keyboard: true }; }
  
  getAdminKeyboard() {
    return { 
      keyboard: [
        [{ text: '📚 Statistics' }, { text: '🛡️ User Management' }],
        [{ text: '💳 Balance Management' }, { text: 'Comming Soon' }],
        [{ text: 'Main Menu' }]
      ], 
      resize_keyboard: true 
    };
  }

  async handleStart(msg, match) {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  const user = await this.db.getUser(userId);
  const isMember = await this.checkChannelMembership(userId);

  if (!user.channel_joined || !isMember) {
    if (!isMember) await this.db.setChannelLeft(userId);
    return this.bot.sendMessage(chatId, 
      `🔒 Channel Membership Required

📢 To use this bot, you must join our official channel first.

✅ After joining, click the button below to verify.`, 
      { 
        parse_mode: 'HTML', 
        reply_markup: { 
          inline_keyboard: [
            [
              { text: '📢 Join Channel', url: config.CHANNEL_LINK }
            ],
            [
              { text: '✅ I Have Joined', callback_data: 'check_join' }
            ]
          ] 
        } 
      }
    );
  }

  if (!user.terms_accepted) {
    return this.bot.sendMessage(chatId, 
      `📝 <b>Terms & Conditions</b>\n\n<b>Dear Users, please read the Terms and Conditions carefully. We may be unable to provide support for issues resulting from not following these terms.</b>`, 
      { 
        parse_mode: 'HTML', 
        reply_markup: { 
          inline_keyboard: [
            [{ 
              text: '©️ Read full Terms and Conditions', 
              url: 'https://telegra.ph/Terms--Conditions-11-17-2' 
            }], 
            [
              { text: '✅ Accept Terms', callback_data: 'accept_terms' }, 
              { text: '❌ Decline', callback_data: 'decline_terms' }
            ]
          ] 
        } 
      }
    );
  }
  
  await this.showMainMenu(chatId, userId);
}
  
  async verifyUserAccess(userId) {
    const user = await this.db.getUser(userId);
    if (!user.channel_joined) return { allowed: false, reason: 'channel' };
    const isMember = await this.checkChannelMembership(userId);
    if (!isMember) {
      await this.db.setChannelLeft(userId);
      return { allowed: false, reason: 'channel_left' };
    }
    if (!user.terms_accepted) return { allowed: false, reason: 'terms' };
    return { allowed: true };
  }

  async showMainMenu(chatId, userId) {
    const user = await this.db.getUser(userId);
    let welcomeMessage = `<b>Welcome to Shein OTP Bot 🚀</b>\n\n`;
    welcomeMessage += `🟢 <b>Balance:</b> ₹${this.payment.formatCurrency(user.balance)}\n`;
    welcomeMessage += `🟢 <b>Minimum Deposit:</b> ₹${config.MIN_DEPOSIT_AMOUNT || 10}\n`;
    welcomeMessage += `\n<b>Use the buttons below to get started!</b>`;
    
    await this.bot.sendMessage(chatId, welcomeMessage, { 
        parse_mode: 'HTML', 
        reply_markup: this.getMainKeyboard() 
    });
}

  async handleCallbackQuery(query) {
    const { message, from, data, id } = query;
    const chatId = message.chat.id;
    const userId = from.id;

  try {
    if (!data.startsWith('waiting_next_otp_')) {
      try {
        await this.bot.answerCallbackQuery(id);
      } catch (error) {
        // Ignore callback answer errors
        console.log('Callback answer error (ignored):', error.message);
      }
    }

    if (!data.startsWith('check_join') && data !== 'accept_terms' && data !== 'decline_terms') {
      const access = await this.verifyUserAccess(userId);
      if (!access.allowed) {
        if (access.reason === 'channel_left') await this.notifyUserLeftChannel(userId);
        return;
      }
    }

    // ✅ Buy new purchase handler ko improve karo
    if (data.startsWith('buy_new_')) {
      try {
        await this.handlePurchase(query);
      } catch (error) {
        console.error('Buy new error:', error);
        // Agar callback expired hai toh direct message bhejo
        if (error.response && error.response.statusCode === 400) {
          await this.bot.sendMessage(chatId, '⚠️ Session expired. Please select the service again.');
        }
      }
      return;
    }

    const handlers = {
      'check_join': () => this.handleJoinCheck(query),
      'accept_terms': () => this.handleTermsAccept(query),
      'decline_terms': () => this.handleTermsDecline(query),
      'add_money_start': () => this.showDepositMenu(chatId, userId),
      'search_service': () => this.handleSearchCommand(message),
      'main_menu': () => this.showMainMenu(chatId, userId),
      'cancel_locked': () => {
        try {
          this.bot.answerCallbackQuery(query.id, { text: '⏳ Cancel option will unlock after 2 minutes.', show_alert: false });
        } catch (e) {}
      },
      'waiting_next_otp_': () => this.handleWaitingNextOTP(query),
    };

    for (const prefix in handlers) {
      if (data.startsWith(prefix)) {
        return await handlers[prefix]();
      }
    }

    if (data.startsWith('buy_')) await this.handlePurchase(query);
    else if (data.startsWith('check_')) await this.handleCheckSMS(query);
    else if (data.startsWith('cancel_')) await this.handleCancelOrder(query);
    else if (data.startsWith('new_number_')) await this.handleNewNumber(query);
    else if (data.startsWith('deposit_')) await this.handleDepositAmount(query);
    else if (data.startsWith('approve_') || data.startsWith('reject_')) await this.handleAdminApproval(query);
    else if (data.startsWith('all_services_')) await this.showAllServices(chatId, userId, parseInt(data.split('_')[2]));
    else if (data.startsWith('admin_')) await this.handleAdminCallback(query);
    else if (data.startsWith('broadcast_')) await this.handleBroadcastCallback(query);
    else if (data.startsWith('pay_check_')) await this.handlePaymentCheck(query);
    else if (data.startsWith('pay_cancel_')) await this.handlePaymentCancel(query);
    else if (data.startsWith('otp_history_')) {
      const page = parseInt(data.split('_')[2]);
    }
  
    if (data === 'buy_new_session') {
      return await this.handleBuyAgain(query);
    }

  } catch (error) {
    console.error('Callback query error:', error);
    
    // ✅ Specific error handling for expired callbacks
    if (error.response && error.response.statusCode === 400 && error.message.includes('too old')) {
      console.log('Callback query expired - ignoring');
      return;
    }
    
    // ✅ Agar koi aur error hai toh user ko inform karo
    try {
      await this.bot.sendMessage(chatId, '❌ Action failed. Please try again.');
    } catch (sendError) {
      console.error('Failed to send error message:', sendError);
    }
  }
}

async handlePaymentCheck(query) {
  const orderId = query.data.split('_')[2];
  const chatId = query.message.chat.id;

  try {
    await this.bot.answerCallbackQuery(query.id, { text: '🔍 Checking payment...' });

    const statusResult = await this.paytmGateway.checkPaymentStatus(orderId);

    if (statusResult.success && statusResult.data) {
      const requestInfo = await this.db.getTopupRequestByUTR(orderId);
      
      if (!requestInfo) {
        await this.bot.sendMessage(chatId, '❌ Payment not found.');
        return;
      }

      const verification = this.paytmGateway.verifyPaymentSuccess(
        statusResult.data,
        orderId,
        requestInfo.amount
      );

      if (verification.valid) {
          
                      await this.db.updateBalance(userId, requestInfo.amount);

        await this.bot.sendMessage(chatId, 
          `✅ <b>Payment Confirmed!</b>\n\nProcessing your balance...`,
          { parse_mode: 'HTML' }
        );
      } else {
        await this.bot.sendMessage(chatId, 
          `⏳ <b>Payment Pending</b>\n\nPlease complete payment and wait.`,
          { parse_mode: 'HTML' }
        );
      }
    } else {
      await this.bot.sendMessage(chatId, 
        `⏳ <b>Not Found Yet</b>\n\nComplete payment and wait 1-2 minutes.`,
        { parse_mode: 'HTML' }
      );
    }

  } catch (error) {
    console.error('Check error:', error);
  }
}


async handlePaymentCancel(query) {
  const orderId = query.data.split('_')[2];
  const chatId = query.message.chat.id;
  const messageId = query.message.message_id;

  try {
    // Stop payment checking
    this.paytmGateway.stopPaymentCheck(orderId);

    // Update request status
    const requestInfo = await this.db.getTopupRequestByUTR(orderId);
    if (requestInfo) {
      await this.db.updateTopupStatus(requestInfo.id, 'rejected');
    }

    // Delete the QR message
    await this.bot.deleteMessage(chatId, messageId);
    
    // Send cancellation message
    await this.bot.sendMessage(chatId, 
      `❌ Payment Cancelled\n\n🆔 Order ID: ${orderId}`,
      { 
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Try Again', callback_data: 'add_money_start' }],
            [{ text: 'Main Menu', callback_data: 'main_menu' }]
          ]
        }
      }
    );

    await this.bot.answerCallbackQuery(query.id, { text: '✅ Cancelled' });

  } catch (error) {
    console.error('Cancel error:', error);
  }
}

  async handleWaitingNextOTP(query) {
    await this.bot.answerCallbackQuery(query.id, { text: '⏳ Still waiting for your next SMS...', show_alert: true });
  }

  startWaitingCountdown(orderId, chatId, messageId, startTime) {
    const fifteenMinutes = 15 * 60 * 1000;
    
    const countdownInterval = setInterval(async () => {
        const job = this.activeJobs.get(orderId);
        if (!job) {
            return clearInterval(countdownInterval);
        }

        const timeElapsed = Date.now() - startTime;
        const timeLeft = Math.max(0, fifteenMinutes - timeElapsed);

        if (timeLeft <= 0) {
            return clearInterval(countdownInterval);
        }
        
        const minutes = Math.floor(timeLeft / 60000);
        const seconds = Math.floor((timeLeft % 60000) / 1000);
        const countdownText = `⏳ Next OTP (${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')})`;
const keyboard = {
  inline_keyboard: [
    [
      { text: countdownText, callback_data: `waiting_next_otp_${orderId}` }
    ],
    [
      { 
        text: `🔄 Buy ${job.serviceName} Again`, 
        callback_data: `buy_new_${job.serviceCode}_${job.serverIndex}`
      }
    ]
  ]
};
        
        try {
            await this.bot.editMessageReplyMarkup(keyboard, { chat_id: chatId, message_id: messageId });
        } catch (e) {
            if (e.response && e.response.statusCode !== 400) {
                console.error("Countdown update error:", e.message);
            }
        }
    }, 1000);

    const job = this.activeJobs.get(orderId);
    if (job) {
        job.countdownInterval = countdownInterval;
        this.activeJobs.set(orderId, job);
    }
}


  async startSMSChecking(orderId, activationId, userId, chatId, price, messageId, phoneNumber, serviceName, serviceCode, countryCode, serverName, serverIndex, providerId) {
  const orderStartTime = Date.now();
  const twoMinutes = 2 * 60 * 1000;
  const fifteenMinutes = 15 * 60 * 1000;
  const maxOtpCount = 6;

  console.log(`🔍 Starting SMS Checking:`, {
    orderId, activationId, providerId, serviceName, phoneNumber
  });

  const jobData = {
    interval: null, 
    startTime: orderStartTime, 
    messageId, 
    userId, 
    price, 
    chatId, 
    phoneNumber, 
    serviceName, 
    activationId,
    serviceCode, 
    countryCode, 
    serverName, 
    serverIndex: serverIndex,
    providerId: providerId, // ✅ PROVIDER ID SAVE KARO
    cancelUpdateInterval: null, 
    countdownInterval: null, 
    otpReceived: false, 
    lastOtp: null, 
    otpCount: 0,
    cancelling: false,
    otpMessageId: null
  };
  
  this.activeJobs.set(orderId, jobData);
  
  const sendOtpMessage = async (code, isFirstOtp = false) => {
  const job = this.activeJobs.get(orderId);
  if (!job) return;

  // ✅ CHECK IF MAXIMUM OTPs REACHED
  const isMaxOtpReached = job.otpCount >= maxOtpCount;
  
  let otpText = '';
  
  if (isMaxOtpReached) {
    otpText = `
🎉 <b>OTP Received!</b>

📱 <b>Number:</b> <code>${phoneNumber}</code>
🛍️ <b>Service:</b> ${serviceName}
🔐 <b>OTP:</b> <code>${code}</code>
📊 <b>OTP Count:</b> ${job.otpCount}/${maxOtpCount}

✅ <b>Maximum OTPs Reached - Session Completed Successfully!</b>
    `.trim();
  } else if (isFirstOtp) {
    otpText = `
🎉 <b>OTP Received!</b>

📱 <b>Number:</b> <code>${phoneNumber}</code>
🛍️ <b>Service:</b> ${serviceName}
🔐 <b>OTP:</b> <code>${code}</code>

⏳ <i>Checking for more OTPs (${job.otpCount}/${maxOtpCount}) for 15 minutes...</i>
    `.trim();
  } else {
    otpText = `
🆕 <b>Another OTP Received!</b>

📱 <b>Number:</b> <code>${phoneNumber}</code>
🛍️ <b>Service:</b> ${serviceName}
🔐 <b>OTP:</b> <code>${code}</code>
📊 <b>OTP Count:</b> ${job.otpCount}/${maxOtpCount}

⏳ <i>Still checking for more OTPs...</i>
    `.trim();
  }

  const keyboard = {
    inline_keyboard: [
      [
        { 
          text: isMaxOtpReached ? '✅ Session Completed' : `⏳ Next OTP (${job.otpCount}/${maxOtpCount})`, 
          callback_data: isMaxOtpReached ? 'session_completed' : `waiting_next_otp_${orderId}` 
        }
      ],
      [
        { 
          text: `🔄 Buy ${serviceName} Again`, 
          callback_data: `buy_new_session`
        }
      ],
      [
        { text: '🛒 Browse Services', callback_data: 'all_services_0' }
      ]
    ]
  };

  try {
    if (isFirstOtp || !job.otpMessageId) {
      const otpMessage = await this.bot.sendMessage(chatId, otpText, {
        parse_mode: 'HTML',
        reply_markup: keyboard
      });
      job.otpMessageId = otpMessage.message_id;
      this.activeJobs.set(orderId, job);
      if (!isMaxOtpReached) {
        this.startWaitingCountdown(orderId, chatId, otpMessage.message_id, Date.now());
      }
    } else {
      await this.bot.editMessageText(otpText, {
        chat_id: chatId,
        message_id: job.otpMessageId,
        parse_mode: 'HTML',
        reply_markup: keyboard
      });
    }
  } catch (error) {
    console.error('OTP message error:', error);
  }
};

  const getUpdatedKeyboard = (timeLeft = null, isOtpReceived = false) => {
    const keyboard = {
      inline_keyboard: [
        [
          { text: '🔄 Check SMS', callback_data: `check_${orderId}` },
          { 
            text: `🔄 Buy Again`, 
            callback_data: `buy_new_${serviceCode}_0` 
          }
        ]
      ]
    };

    if (timeLeft !== null && timeLeft > 0 && !isOtpReceived) {
      const minutes = Math.floor(timeLeft / 60000);
      const seconds = Math.floor((timeLeft % 60000) / 1000);
      const countdownText = `🔒 Cancel (${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')})`;
      keyboard.inline_keyboard.push([{ text: countdownText, callback_data: 'cancel_locked' }]);
    } else if (timeLeft !== null && !isOtpReceived) {
      keyboard.inline_keyboard.push([{ text: '❌ Cancel Order', callback_data: `cancel_${orderId}` }]);
    }

    return keyboard;
  };

  try {
    const initialKeyboard = getUpdatedKeyboard(twoMinutes);
    await this.bot.editMessageReplyMarkup(initialKeyboard, { 
      chat_id: chatId, 
      message_id: messageId 
    });
  } catch (error) {
  
  }

  const updateCancelButton = async () => {
    const job = this.activeJobs.get(orderId);
    if (!job || job.otpReceived) {
      if (job?.cancelUpdateInterval) clearInterval(job.cancelUpdateInterval);
      return;
    }
    
    try {
      const timeElapsed = Date.now() - job.startTime;
      const timeLeft = Math.max(0, twoMinutes - timeElapsed);
      
      const updatedKeyboard = getUpdatedKeyboard(timeLeft);
      
      await this.bot.editMessageReplyMarkup(updatedKeyboard, { 
        chat_id: chatId, 
        message_id: messageId 
      });

      if (timeLeft <= 0) {
        clearInterval(job.cancelUpdateInterval);
      }
    } catch (e) {
     
    }
  };

  jobData.cancelUpdateInterval = setInterval(updateCancelButton, 1000);
  this.activeJobs.set(orderId, jobData);


const checkInterval = setInterval(async () => {
  const currentJob = this.activeJobs.get(orderId);
  if (!currentJob) return clearInterval(checkInterval);

  try {

    const orderData = await this.universalAPI.checkOrder(
      currentJob.activationId, 
      currentJob.providerId
    );

    console.log(`🔍 SMS Check Result for ${orderId}:`, {
      success: orderData.success,
      status: orderData.status,
      code: orderData.code,
      error: orderData.error
    });

    if (orderData.success && orderData.status === 'SUCCESS' && orderData.code && orderData.code !== currentJob.lastOtp) {
      const code = orderData.code;
      console.log(`🎉 OTP Received for ${orderId}: ${code}`);
      
      currentJob.lastOtp = code;
      currentJob.otpCount += 1;

      // ✅ STATUS 3 CALL FOR EACH OTP RECEIVED (MAX 6 TIMES)
      if (currentJob.otpCount <= 6) {
        try {
          console.log(`🔄 Sending status 3 for OTP #${currentJob.otpCount}`);
          const statusResult = await this.universalAPI.setOrderStatus(
            currentJob.activationId,
            currentJob.providerId,
            3 // ✅ STATUS 3 FOR RECEIVED OTP
          );
          console.log(`✅ Status 3 API Response:`, statusResult);
        } catch (statusError) {
          console.error(`❌ Status 3 API Error:`, statusError);
        }
      }

      await this.notifier.otpReceived({
        user_id: userId,
        service: serviceName,
        phone: phoneNumber,
        order_id: orderId
      }, code);

      if (!currentJob.otpReceived) {
        currentJob.otpReceived = true;
        await this.db.updateOrderOTP(orderId, code);
        
        if (currentJob.cancelUpdateInterval) clearInterval(currentJob.cancelUpdateInterval);
        await sendOtpMessage(code, true);

      } else {
        // ✅ MAXIMUM OTPs REACHED - UPDATE EXISTING MESSAGE
        if (currentJob.otpCount >= maxOtpCount) {
          console.log(`✅ Maximum OTPs (${maxOtpCount}) reached for order ${orderId}`);
          
          // ✅ FINAL STATUS 3 CALL FOR LAST OTP
          try {
            const finalStatusResult = await this.universalAPI.setOrderStatus(
              currentJob.activationId,
              currentJob.providerId,
              3
            );
            console.log(`✅ Final Status 3 API Response:`, finalStatusResult);
          } catch (finalError) {
            console.error(`❌ Final Status 3 API Error:`, finalError);
          }
          
          // ✅ UPDATE THE EXISTING OTP MESSAGE INSTEAD OF SENDING NEW ONE
          const maxOtpText = `
🎉 <b>OTP Received!</b>

📱 <b>Number:</b> <code>${phoneNumber}</code>
🛍️ <b>Service:</b> ${serviceName}
🔐 <b>OTP:</b> <code>${code}</code>
📊 <b>OTP Count:</b> ${currentJob.otpCount}/${maxOtpCount}

✅ <b>Maximum OTPs Reached - Session Completed Successfully!</b>
          `.trim();

          const maxOtpKeyboard = {
            inline_keyboard: [
              [
                { 
                  text: `🔄 Buy ${serviceName} Again`, 
                  callback_data: `buy_new_session`
                }
              ],
              [
                { text: '🛒 Browse Services', callback_data: 'all_services_0' }
              ]
            ]
          };

          try {
            await this.bot.editMessageText(maxOtpText, {
              chat_id: chatId,
              message_id: currentJob.otpMessageId,
              parse_mode: 'HTML',
              reply_markup: maxOtpKeyboard
            });
          } catch (editError) {
            console.error('Failed to update max OTP message:', editError);
          }
          
          // ✅ CLEANUP JOB
          if (currentJob.interval) clearInterval(currentJob.interval);
          if (currentJob.cancelUpdateInterval) clearInterval(currentJob.cancelUpdateInterval);
          if (currentJob.countdownInterval) clearInterval(currentJob.countdownInterval);
          this.activeJobs.delete(orderId);
          return;
        } else {
          // ✅ NORMAL OTP UPDATE (NOT MAXIMUM)
          await sendOtpMessage(code, false);
        }
      }
      this.activeJobs.set(orderId, currentJob);
      
    } else if (orderData.status === 'CANCELLED') {
      console.log(`❌ Order ${orderId} cancelled by API`);
      this.cleanupJob(orderId);
      await this.db.removeActiveOrder(orderId);
      
      const cancelKeyboard = {
        inline_keyboard: [
          [
            { text: '🛒 Browse Services', callback_data: 'all_services_0' }
          ]
        ]
      };
      
      await this.bot.editMessageText(
        '❌ Order cancelled by system.', 
        { 
          chat_id: chatId, 
          message_id: messageId,
          parse_mode: 'HTML',
          reply_markup: cancelKeyboard
        }
      );
    } else if (!orderData.success) {
      console.error(`❌ API Error for ${orderId}:`, orderData.error);
    }
  } catch (error) { 
    console.error(`❌ SMS checking error for ${orderId}:`, error); 
  }
}, 3000);

  jobData.interval = checkInterval;
  this.activeJobs.set(orderId, jobData);

  // Auto timeout after 15 minutes
  setTimeout(async () => {
    if (this.activeJobs.has(orderId)) {
      const job = this.activeJobs.get(orderId);
      this.cleanupJob(orderId);

      try {
        // ✅ PROVIDER ID USE KARO CANCELLATION MEIN BHI
        await this.universalAPI.cancelOrder(job.activationId, job.providerId);
      } catch (cancelError) {
        console.error(`Auto cancel failed for ${orderId}:`, cancelError.message);
      }

      await this.db.removeActiveOrder(orderId);
      
      if (!job.otpReceived) {
        await this.db.cancelOrder(orderId);
        await this.db.updateBalance(job.userId, job.price);
        
        const refundMessage = `❌ <b>Order Expired & Auto Cancelled</b>\n\n🆔 Order ID: ${orderId}\n💰 Refunded: ₹${job.price}\n⏰ No OTP received within 15 minutes.`;
        
        await this.bot.editMessageText(refundMessage, { 
          chat_id: chatId, 
          message_id: job.messageId, 
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                { 
                  text: `🔄 Buy ${serviceName} Again`, 
                  callback_data: `buy_new_session`
                }
              ],
              [
                { text: '🛒 Browse Services', callback_data: 'all_services_0' },
              ]
            ]
          }
        }).catch(() => {});
        
      } else {
        const expiredMessage = `⏰ <b>Session Completed</b>\n\n🆔 Order ID: ${orderId}\n✅ ${job.otpCount} OTPs Received\n⏳ 15-minute session completed.`;
        
        await this.bot.editMessageText(expiredMessage, { 
          chat_id: chatId, 
          message_id: job.messageId, 
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [
              [
                { 
                  text: `🔄 Buy ${serviceName} Again`, 
                  callback_data: `buy_new_session`
                }
              ],
              [
                { text: '🛒 Browse Services', callback_data: 'all_services_0' },
              ]
            ]
          }
        }).catch(() => {});
      }
    }
  }, fifteenMinutes);
}

async handleCheckSMS(query) {
  const chatId = query.message.chat.id;
  const orderId = query.data.split('_')[1];

  try {
    const job = this.activeJobs.get(orderId);
    if (!job) return await this.bot.answerCallbackQuery(query.id, { text: '❌ Order not found or already completed' });

    await this.bot.answerCallbackQuery(query.id, { text: '🔍 Checking for OTP...' });
    const orderData = await this.universalAPI.checkOrder(
        currentJob.activationId, 
        currentJob.providerId
      );

      if (orderData.success && orderData.status === 'SUCCESS' && orderData.code) {
      const code = orderData.code;
      job.lastOtp = code;
      job.otpCount += 1;

      await this.notifier.otpReceived({
        user_id: job.userId,
        service: job.serviceName,
        phone: job.phoneNumber,
        order_id: orderId
      }, code);

      if (!job.otpReceived) {
        job.otpReceived = true;
        await this.db.updateOrderOTP(orderId, code);
        
        const otpMessage = await this.bot.sendMessage(chatId, 
          `🎉 <b>OTP Received!</b>\n\n` +
          `📱 <b>Number:</b> <code>${job.phoneNumber}</code>\n` +
          `🛍️ <b>Service:</b> ${job.serviceName}\n` +
          `🔐 <b>OTP:</b> <code>${code}</code>\n\n` +
          `⏳ <i>Checking for more OTPs (${job.otpCount}/6) for 15 minutes...</i>`,
          {
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [
                [
                  { 
                    text: '⏳ Next OTP (15:00)', 
                    callback_data: `waiting_next_otp_${orderId}` 
                  }
                ],
                [
                  { 
                    text: `🔄 Buy ${job.serviceName} Again`, 
                    callback_data: `buy_new_${job.serviceCode}_0` 
                  }
                ],
                [
                  { text: '🛒 Browse Services', callback_data: 'all_services_0' }
                ]
              ]
            }
          }
        );

        job.otpMessageId = otpMessage.message_id;
        this.activeJobs.set(orderId, job);
        this.startWaitingCountdown(orderId, chatId, otpMessage.message_id, Date.now());
        
      } else {
        await this.bot.sendMessage(chatId, 
          `🆕 <b>Another OTP Received!</b>\n\n` +
          `📱 <b>Number:</b> <code>${job.phoneNumber}</code>\n` +
          `🛍️ <b>Service:</b> ${job.serviceName}\n` +
          `🔐 <b>OTP:</b> <code>${code}</code>\n` +
          `📊 <b>OTP Count:</b> ${job.otpCount}/6\n\n` +
          `⏳ <i>Still checking for more OTPs...</i>`,
          { parse_mode: 'HTML' }
        );

        if (job.otpCount >= 6) {
          await this.bot.sendMessage(chatId, 
            `✅ <b>Maximum OTPs Reached!</b>\n\n` +
            `📱 <b>Number:</b> <code>${job.phoneNumber}</code>\n` +
            `🛍️ <b>Service:</b> ${job.serviceName}\n` +
            `📊 <b>Total OTPs Received:</b> ${job.otpCount}/6\n\n` +
            `🎉 <i>Session completed successfully!</i>`,
            { parse_mode: 'HTML' }
          );
          
          this.cleanupJob(orderId);
        }
      }
      this.activeJobs.set(orderId, job);
    }
  } catch (error) { 
    console.error('Check SMS error:', error); 
  }
}

  async handleAdminCallback(query) {
    const chatId = query.message.chat.id;
    const userId = query.from.id;
    const data = query.data;

    if (userId !== config.ADMIN_ID) {
      await this.bot.answerCallbackQuery(query.id, { text: '❌ Unauthorized' });
      return;
    }

    try {

      if (data === 'admin_stats') {
        await this.showAdminStats(chatId);
      }
      else if (data === 'admin_users') {
        await this.showUserManagement(chatId);
      }
      else if (data === 'admin_balance') {
        await this.showBalanceManagement(chatId);
      }
      else if (data === 'admin_back') {
        await this.showAdminPanel(chatId, query.message.message_id);
      }
      else if (data === 'admin_deposit_start') {
        await this.handleManualDeposit(chatId);
      }
      else if (data === 'admin_deduct_start') {
        await this.handleBalanceDeduction(chatId);
      }
      else if (data === 'admin_monthly_reset_start') {
        await this.handleMonthlyDepositReset(chatId);
      }
      else if (data === 'admin_monthly_set_start') {
        await this.handleMonthlyDepositSet(chatId);
      }
      else if (data === 'admin_user_search') {
        await this.handleUserSearch(chatId);
      }
      else if (data === 'admin_user_list') {
        await this.showAllUsers(chatId);
      }
      else if (data === 'admin_balance_reports') {
        await this.showBalanceReports(chatId);
      }
      else if (data.startsWith('admin_top_depositors_')) {
          const page = parseInt(data.split('_')[3]);
          await this.showTopDepositors(chatId, page, query.message.message_id);
      }
      else if (data.startsWith('admin_all_depositors_')) {
          const page = parseInt(data.split('_')[3]);
          await this.showAllDepositors(chatId, page, query.message.message_id);
      }
      else {
      }

    } catch (error) {
      console.error('Admin callback error:', error);
      await this.bot.sendMessage(chatId, '❌ Admin operation failed: ' + error.message);
    }
  }
  

  async handleBalanceDeduction(chatId) {
    this.setUserState(config.ADMIN_ID, 'admin_awaiting_deduct_user');

    await this.bot.sendMessage(chatId, `
➖ <b>Deduct Balance</b>

Please enter the User ID to deduct balance from:
    `.trim(), {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Cancel', callback_data: 'admin_balance' }]
        ]
      }
    });
  }

async handleUserSearch(chatId) {
    this.setUserState(config.ADMIN_ID, 'admin_awaiting_search_user');

    await this.bot.sendMessage(chatId, `
🔍 <b>Search User</b>

Please enter User ID, name, or username to search:
    `.trim(), {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Cancel', callback_data: 'admin_users' }]
        ]
      }
    });
}

async handleAdminSearchUserInput(chatId, searchQuery) {
    try {
        console.log(`🔍 Admin searching for: "${searchQuery}"`);
        
        const users = await this.db.searchUsers(searchQuery);
        
        console.log(`📊 Raw search results:`, users);
        
        if (users.length === 0) {
            await this.bot.sendMessage(chatId, 
                '❌ <b>No Users Found</b>\n\n' +
                `No users found for: <code>${searchQuery}</code>\n\n` +
                'Try searching by:\n' +
                '• User ID\n' +
                '• First Name\n' +
                '• Username',
                { parse_mode: 'HTML' }
            );
            return;
        }

        let searchResults = `🔍 <b>Search Results for "${searchQuery}"</b>\n\n`;
        
        users.forEach((user, index) => {
            console.log(`👤 Processing user ${index + 1}:`, user);
            searchResults += `👤 <b>User ${index + 1}:</b>\n`;
            searchResults += `🆔 <b>ID:</b> <code>${user.user_id}</code>\n`;
            searchResults += `👤 <b>Name:</b> ${user.first_name || 'N/A'}\n`;
            searchResults += `📱 <b>Username:</b> ${user.username ? '@' + user.username : 'N/A'}\n`;
            searchResults += `💳 <b>Current Balance:</b> ₹${user.balance || 0}\n`;
            searchResults += `💰 <b>Total Recharge:</b> ₹${user.total_recharge || 0}\n`;
            searchResults += `💸 <b>Total Spent:</b> ₹${user.total_spent || 0}\n`;
            searchResults += `📊 <b>Monthly Spent:</b> ₹${user.monthly_spent || 0}\n`;
            searchResults += `────────────────────\n\n`;
        });

        if (searchResults.length > 4096) {
            searchResults = searchResults.substring(0, 4000) + '\n\n... (results truncated)';
        }

        const keyboard = {
            inline_keyboard: [
                [{ text: '🔍 Search Again', callback_data: 'admin_user_search' }],
                [{ text: '📋 All Users', callback_data: 'admin_user_list' }],
                [{ text: '🔙 Back to User Management', callback_data: 'admin_users' }]
            ]
        };

        console.log(`📤 Sending message to bot...`);
        await this.bot.sendMessage(chatId, searchResults, {
            parse_mode: 'HTML',
            reply_markup: keyboard
        });
        console.log(`✅ Message sent successfully`);

    } catch (error) {
        console.error('❌ Admin search error:', error);
        await this.bot.sendMessage(chatId, 
            '❌ Error searching users. Please try again.'
        );
    }
    
    this.clearUserState(config.ADMIN_ID);
}

  async showAllUsers(chatId) {
    const users = await this.db.getAllUsers(50);

    let usersText = `
👥 <b>All Users</b> (Latest 50)

`;

    users.forEach((user, index) => {
      usersText += `\n${index + 1}. <b>${user.first_name || 'Unknown'}</b>\n`;
      usersText += `   🆔: <code>${user.user_id}</code> | 💰: ₹${user.balance}\n`;
      usersText += `   📅 Joined: ${new Date(user.joined_date).toLocaleDateString()}\n`;
    });

    const keyboard = {
      inline_keyboard: [
        [{ text: '🔁 Back', callback_data: 'admin_users' }]
      ]
    };

    await this.bot.sendMessage(chatId, usersText, {
      parse_mode: 'HTML',
      reply_markup: keyboard
    });
  }

  async showBalanceReports(chatId) {
    const totalUsers = await this.db.getTotalUsers();
    const totalRevenue = await this.db.getTotalRevenue();

    const reportText = `
🏦 <b>Balance Reports</b>

👥 Total Users: ${totalUsers}
💵 Total Revenue: ₹${this.payment.formatCurrency(totalRevenue)}

♻️ More detailed reports coming soon...
    `;

    const keyboard = {
      inline_keyboard: [
        [{ text: '🔁 Back', callback_data: 'admin_balance' }]
      ]
    };

    await this.bot.sendMessage(chatId, reportText, {
      parse_mode: 'HTML',
      reply_markup: keyboard
    });
  }

  async handleJoinCheck(query) {
    const chatId = query.message.chat.id;
    const userId = query.from.id;

    const isMember = await this.checkChannelMembership(userId);

    if (isMember) {
      await this.db.setChannelJoined(userId);

      try {
        await this.bot.deleteMessage(chatId, query.message.message_id);
      } catch (error) {
        console.log('Could not delete message:', error.message);
      }

      await this.bot.sendMessage(chatId, '✅ Channel verification successful! Please accept terms to continue.');

     const termsMessage = `
📝 <b>Terms & Conditions</b>\n\n<b>Dear Users,\n\nThere are important Terms and Conditions provided below. Please read them carefully. If you face any issues or problems that are a result of not following these Terms, we may be unable to provide you with support or assistance.</b>`;

const keyboard = {
    inline_keyboard: [
        [{
            text: '©️ Read full Terms and Conditions',
            url: 'https://telegra.ph/'
        }],
        [{ text: '✅ Accept Terms', callback_data: 'accept_terms' },
        { text: '❌ Decline', callback_data: 'decline_terms' }]
    ]
}

      await this.bot.sendMessage(chatId, termsMessage, {
        parse_mode: 'HTML',
        reply_markup: keyboard
      });
    } else {
      await this.bot.sendMessage(chatId, '❌ You haven\'t joined the channel yet!');

      await this.bot.answerCallbackQuery(query.id, {
        text: '❌ Please join the channel first',
        show_alert: false
      });
    }
  }

  async handleTermsAccept(query) {
    const chatId = query.message.chat.id;
    const userId = query.from.id;

    try {
        console.log('📊 Setting terms accepted for user:', userId);
        await this.db.setTermsAccepted(userId);
        console.log('✅ Terms set successfully in database');

        try {
            await this.bot.editMessageText('✅ Terms accepted! Welcome to Fire OTP Bot.', {
                chat_id: chatId,
                message_id: query.message.message_id
            });
            console.log('✅ Message edited successfully');
        } catch (editError) {
            console.log('⚠️ Edit failed, sending new message');
            await this.bot.sendMessage(chatId, '✅ Terms accepted! Welcome to Fire OTP Bot.');
        }

        this.clearUserState(userId);

        console.log('🎯 Showing main menu for user:', userId);
        await this.showMainMenu(chatId, userId);

    } catch (error) {
        console.error('❌ Terms accept error:', error);
        await this.bot.sendMessage(chatId, '❌ Error accepting terms. Please try /start again.');
    }
  }

  async handleTermsDecline(query) {
    const chatId = query.message.chat.id;
    await this.bot.editMessageText('❌ You must accept the terms to use this bot.', {
      chat_id: chatId,
      message_id: query.message.message_id
    });
  }

    async handleServiceCommand(msg, serviceId) {
    const chatId = msg.chat.id;
    const userId = msg.from.id;

    const access = await this.verifyUserAccess(userId);
    if (!access.allowed) {
      if (access.reason === 'channel_left') {
        await this.bot.sendMessage(chatId, '❌ You left the channel! Please rejoin to continue.', {
          reply_markup: {
            inline_keyboard: [
              [{ text: '📢 Rejoin Channel', url: config.CHANNEL_LINK }]
            ]
          }
        });
      }
      await this.handleStart(msg);
      return;
    }

    await this.showServiceDetails(chatId, userId, serviceId);
  }

  async showServiceDetails(chatId, userId, serviceId, preselectedServerIndex = null) {
  const service = config.SERVICES[serviceId];
  const servers = config.SERVICE_SERVERS[serviceId] || config.SERVICE_SERVERS.DEFAULT;
  const user = await this.db.getUser(userId);
  
  let serviceMessage = `
🛍️ <b>${service.name} Service</b>

📊 <b>Service Details:</b>
• Product: ${service.name}
• Country: India 🇮🇳
`;

  serviceMessage += `
💰 <b>Your Balance:</b> ₹${this.payment.formatCurrency(user.balance)}`;

  serviceMessage += `\n\n⚡ <b>Available Servers:</b>`;

  const keyboard = {
    inline_keyboard: []
  };

  servers.forEach((server, index) => {
    // ✅ Use server.price directly since you removed monthly pricing and discounts
    const finalPrice = server.price;
    
    let buttonText = `${server.name} - ₹${finalPrice}`;
    if (preselectedServerIndex !== null && index === parseInt(preselectedServerIndex)) {
      buttonText = `👉 ${buttonText} 👈`;
    }

    keyboard.inline_keyboard.push([
      {
        text: buttonText,
        callback_data: `buy_${serviceId}_${index}`
      }
    ]);
  });

  keyboard.inline_keyboard.push([
    { text: 'Back', callback_data: 'all_services_0' }
  ]);

  await this.bot.sendMessage(chatId, serviceMessage, {
    parse_mode: 'HTML',
    reply_markup: keyboard
  });
}

  async handleSearchCommand(msg, searchTerm = '') {
    const chatId = msg.chat.id;
    const userId = msg.from.id;

    const access = await this.verifyUserAccess(userId);
    if (!access.allowed) {
      await this.handleChannelBlock(chatId, access.reason);
      return;
    }

    if (!searchTerm) {
      this.setUserState(userId, 'awaiting_search');
      await this.bot.sendMessage(chatId, `
🔍 <b>Search Services</b>

Please enter the service name you want to search for:

Example: <code>shein</code>, <code>amazon</code>, <code>facebook</code>
      `.trim(), {
        parse_mode: 'HTML',
        reply_markup: this.getCancelKeyboard()
      });
      return;
    }

    await this.showSearchResults(chatId, userId, searchTerm);
  }

  async showSearchResults(chatId, userId, searchTerm) {
  const user = await this.db.getUser(userId);
  const cleanSearchTerm = searchTerm.toLowerCase().replace(/\s+/g, '');
  const searchResults = Object.entries(config.SERVICES)
    .filter(([serviceId, service]) => {
      const cleanServiceName = service.name.toLowerCase().replace(/\s+/g, '');
      const cleanServiceId = serviceId.toLowerCase().replace(/\s+/g, '');
      
      return cleanServiceName.includes(cleanSearchTerm) ||
             cleanServiceId.includes(cleanSearchTerm) ||
             service.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
             serviceId.toLowerCase().includes(searchTerm.toLowerCase());
    })
    .slice(0, 30);

  if (searchResults.length === 0) {
    await this.bot.sendMessage(chatId, `
❌ <b>No Services Found</b>

No services found for: <code>${searchTerm}</code>

Please try a different search term.
    `.trim(), {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔙 Back to All Services', callback_data: 'all_services_0' }]
        ]
      }
    });
    return;
  }

  let searchText = `🔍 <b>Search Results for "${searchTerm}"</b>\n\n`;
  searchText += `<b>Please select service below 👇</b>\n\n`;

  searchResults.forEach(([serviceId, service], index) => {
    searchText += `${index + 1}. ${service.name} ➤ ${service.command}\n`;
  });

  const keyboard = {
    inline_keyboard: [
      [{ text: '🔙 Back to All Services', callback_data: 'all_services_0' }]
    ]
  };

  await this.bot.sendMessage(chatId, searchText, {
    parse_mode: 'HTML',
    reply_markup: keyboard
  });
}

  async showAllServices(chatId, userId, page = 0) {
    const access = await this.verifyUserAccess(userId);
    if (!access.allowed) {
      await this.handleChannelBlock(chatId, access.reason);
      return;
    }

    const user = await this.db.getUser(userId);
    const servicesPerPage = 30;
    const allServices = Object.entries(config.SERVICES);
    const totalPages = Math.ceil(allServices.length / servicesPerPage);

    const startIndex = page * servicesPerPage;
    const endIndex = startIndex + servicesPerPage;
    const pageServices = allServices.slice(startIndex, endIndex);

    let servicesText = `📋 <b>All Available Services</b> (Page ${page + 1}/${totalPages})\n\n`;

    pageServices.forEach(([serviceId, service], index) => {
      const globalIndex = startIndex + index + 1;
      servicesText += `${globalIndex}. ${service.name} ➤ ${service.command}\n`;
    });

    const keyboard = {
      inline_keyboard: []
    };

    if (totalPages > 1) {
      const paginationRow = [];
      if (page > 0) {
        paginationRow.push({
          text: '⬅️ Previous',
          callback_data: `all_services_${page - 1}`
        });
      }
      if (page < totalPages - 1) {
        paginationRow.push({
          text: 'Next ➡️',
          callback_data: `all_services_${page + 1}`
        });
      }

      if (paginationRow.length > 0) {
        keyboard.inline_keyboard.push(paginationRow);
      }
    }

    keyboard.inline_keyboard.push([
      { text: 'Main Menu', callback_data: 'main_menu' }
    ]);

    this.setUserPagination(userId, page);

    await this.bot.sendMessage(chatId, servicesText, {
      parse_mode: 'HTML',
      reply_markup: keyboard
    });
  }

  async handlePurchase(query) {
  const chatId = query.message.chat.id;
  const userId = query.from.id;

  const access = await this.verifyUserAccess(userId);
  if (!access.allowed) {
    await this.handleChannelBlock(chatId, access.reason);
    return;
  }

  await this.bot.answerCallbackQuery(query.id);

  let serviceId, serverIndex;
  
  if (query.data.startsWith('buy_new_')) {
    // ✅ "Buy Again" se aaya hai - session se details lo
    const session = this.getUserSession(userId);
    if (session) {
      serviceId = session.serviceId;
      serverIndex = session.serverIndex;
      console.log(`🔄 Buy Again from session: ${serviceId}, Server: ${serverIndex}`);
    } else {
      // Agar session nahi hai toh normal tarike se
      [, , serviceId, serverIndex] = query.data.split('_');
    }
  } else {
    // Normal purchase
    [, serviceId, serverIndex] = query.data.split('_');
  }

  const service = config.SERVICES[serviceId];
  const servers = config.SERVICE_SERVERS[serviceId] || config.SERVICE_SERVERS.DEFAULT;
  const server = servers[parseInt(serverIndex)];
  const providerId = server.apiprovider || "1";
  
  if (!service || !server) {
    await this.bot.sendMessage(chatId, 'Service is not active...');
    return;
  }

  const user = await this.db.getUser(userId);

  // ✅ Use server.price directly since you removed monthly pricing and discounts
  const finalPrice = server.price;

  if (user.balance < finalPrice) {
    await this.bot.sendMessage(chatId,
      `❌ <b>Insufficient Balance</b>\n\n💰 Required: ₹${finalPrice}\n💳 Your Balance: ₹${this.payment.formatCurrency(user.balance)}\n\nPlease deposit money to continue.`,
      { parse_mode: 'HTML' }
    );
    return;
  }

  const processingMsg = await this.bot.sendMessage(chatId,
    `🔄 <b>Processing Order...</b>\n\n📱 Service: ${service.name}\n💰 Price: ₹${finalPrice}`,
    { 
      parse_mode: 'HTML'
    }
  );

  try {
    await this.db.updateBalance(userId, -finalPrice);

    const result = await this.universalAPI.buyNumber(
  server.service, 
  server.country, 
  providerId,
  server.operator
);

    console.log('🔍 API Response:', JSON.stringify(result));

    if (!result.success) {
      await this.db.updateBalance(userId, finalPrice);
      await this.bot.editMessageText(
        `❌ <b>Order Failed</b>\n\n${result.error || 'Unknown API error'}\n\n💰 Refunded: ₹${finalPrice}`,
        {
          chat_id: chatId,
          message_id: processingMsg.message_id,
          parse_mode: 'HTML'
        }
      );
      return;
    }

    const uniqueOrderId = `ORD${Date.now()}${Math.random().toString(36).substr(2, 5)}`.toUpperCase();

    let formattedPhone = result.number;
    if (formattedPhone.startsWith('+91')) {
      formattedPhone = formattedPhone.substring(3);
    } else if (formattedPhone.startsWith('91') && formattedPhone.length === 12) {
      formattedPhone = formattedPhone.substring(2);
    }

    await this.db.addOrder({
      user_id: userId,
      service: service.name,
      phone: formattedPhone,
      price: finalPrice,
      order_id: uniqueOrderId,
      activation_id: result.orderId,
      status: 'active',
      server_used: server.name,
      original_price: server.price,
    });

    await this.db.addActiveOrder({
      order_id: uniqueOrderId,
      activation_id: result.orderId,
      user_id: userId,
      phone: formattedPhone,
      product: service.name,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      server_used: server.name
    });

    this.saveUserSession(userId, {
      serviceId: serviceId,
      serverIndex: parseInt(serverIndex),
      serviceName: service.name,
      serverName: server.name,
      countryCode: server.country,
      price: finalPrice,
      providerId: providerId
    });

    const successText = `
✅ <b>Number Purchased!</b>

📱 <b>Number:</b> <code>${formattedPhone}</code>
🛍️ <b>Service:</b> ${service.name}
💰 <b>Price:</b> ₹${finalPrice}

⏰ <b>Time Limit:</b> 15 minutes
📩 <b>Waiting for SMS...</b>`;

    await this.notifier.orderPlaced({
      user_id: userId,
      service: service.name,
      phone: formattedPhone,
      price: finalPrice,
      order_id: uniqueOrderId,
      original_price: server.price,
    });

    await this.bot.editMessageText(successText, {
      chat_id: chatId,
      message_id: processingMsg.message_id,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '🔄 Check SMS', callback_data: `check_${uniqueOrderId}` },
          ],
          [
            { text: '🔒 Cancel (02:00)', callback_data: 'cancel_locked' }
          ],
          [
            { 
              text: `🔄 Buy ${service.name} Again`, 
              callback_data: `buy_new_session`
            }
          ],
        ]
      }
    });

    this.startSMSChecking(uniqueOrderId, result.orderId, userId, chatId, finalPrice, 
      processingMsg.message_id, formattedPhone, service.name, serviceId, server.country, server.name, parseInt(serverIndex), providerId);

  } catch (error) {
    console.error('Purchase error:', error);
    await this.db.updateBalance(userId, finalPrice);
    
    await this.bot.editMessageText(
      `❌ <b>Purchase Failed</b>\n\n${error.message || 'Purchase failed. Refund issued.'}\n\n💰 Refunded: ₹${finalPrice}`,
      {
        chat_id: chatId,
        message_id: processingMsg.message_id,
        parse_mode: 'HTML'
      }
    );
  }
}

async handleBuyAgain(query) {
  const chatId = query.message.chat.id;
  const userId = query.from.id;
  const data = query.data;

  try {
    await this.bot.answerCallbackQuery(query.id, { text: '🔄 Processing...' });

    const session = this.getUserSession(userId);
    if (!session) {
      await this.bot.sendMessage(chatId, '❌ No recent purchase found. Please select service manually.');
      return;
    }

    const { serviceId, serverIndex, serviceName, serverName, price, providerId } = session;

    console.log(`🔄 Buy Again from session: ${serviceId}, Server: ${serverIndex}`);

    const service = config.SERVICES[serviceId];
    const servers = config.SERVICE_SERVERS[serviceId] || config.SERVICE_SERVERS.DEFAULT;
    const server = servers[parseInt(serverIndex)];

    if (!service || !server) {
      await this.bot.sendMessage(chatId, '❌ Service not available anymore.');
      return;
    }

    const user = await this.db.getUser(userId);

    // ✅ Use server.price directly
    const finalPrice = server.price;

    if (user.balance < finalPrice) {
      await this.bot.sendMessage(chatId,
        `❌ <b>Insufficient Balance</b>\n\n💰 Required: ₹${finalPrice}\n💳 Your Balance: ₹${this.payment.formatCurrency(user.balance)}`,
        { parse_mode: 'HTML' }
      );
      return;
    }

    // ✅ Processing message
    const processingMsg = await this.bot.sendMessage(chatId,
      `🔄 <b>Buying Again...</b>\n\n📱 Service: ${service.name}\n💰 Price: ₹${finalPrice}`,
      { parse_mode: 'HTML' }
    );

    await this.db.updateBalance(userId, -finalPrice);

    const result = await this.universalAPI.buyNumber(
  server.service, 
  server.country, 
  providerId
);
    if (!result.success) {
      await this.db.updateBalance(userId, finalPrice);
      await this.bot.editMessageText(
        `❌ <b>Order Failed</b>\n\n${result.error}\n\n💰 Refunded: ₹${finalPrice}`,
        {
          chat_id: chatId,
          message_id: processingMsg.message_id,
          parse_mode: 'HTML'
        }
      );
      return;
    }

    const uniqueOrderId = `ORD${Date.now()}${Math.random().toString(36).substr(2, 5)}`.toUpperCase();

    let formattedPhone = result.number;
    if (formattedPhone.startsWith('+91')) {
      formattedPhone = formattedPhone.substring(3);
    } else if (formattedPhone.startsWith('91') && formattedPhone.length === 12) {
      formattedPhone = formattedPhone.substring(2);
    }

    await this.db.addOrder({
      user_id: userId,
      service: service.name,
      phone: formattedPhone,
      price: finalPrice,
      order_id: uniqueOrderId,
      activation_id: result.orderId,
      status: 'active',
      server_used: server.name,
      original_price: server.price,
    });

    await this.db.addActiveOrder({
      order_id: uniqueOrderId,
      activation_id: result.orderId,
      user_id: userId,
      phone: formattedPhone,
      product: service.name,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      server_used: server.name
    });

    // ✅ Session update karo with same details
    this.saveUserSession(userId, {
      serviceId: serviceId,
      serverIndex: parseInt(serverIndex),
      serviceName: service.name,
      serverName: server.name,
      countryCode: server.country,
      price: finalPrice
    });

    const successText = `
✅ <b>Number Purchased Again!</b>

📱 <b>Number:</b> <code>${formattedPhone}</code>
🛍️ <b>Service:</b> ${service.name}
💰 <b>Price:</b> ₹${finalPrice}

⏰ <b>Time Limit:</b> 15 minutes
📩 <b>Waiting for SMS...</b>`;

    await this.notifier.orderPlaced({
      user_id: userId,
      service: service.name,
      phone: formattedPhone,
      price: finalPrice,
      order_id: uniqueOrderId
    });

    await this.bot.editMessageText(successText, {
      chat_id: chatId,
      message_id: processingMsg.message_id,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '🔄 Check SMS', callback_data: `check_${uniqueOrderId}` },
          ],
          [
            { text: '🔒 Cancel (02:00)', callback_data: 'cancel_locked' }
          ],
          [
            { 
              text: `🔄 Buy ${service.name} Again`, 
              callback_data: `buy_new_session`
            }
          ],
        ]
      }
    });

    this.startSMSChecking(
  uniqueOrderId, 
  result.orderId, 
  userId, 
  chatId, 
  finalPrice, 
  processingMsg.message_id, 
  formattedPhone, 
  service.name, 
  serviceId, 
  server.country, 
  server.name, 
  parseInt(serverIndex),
  providerId
);

  } catch (error) {
    console.error('Buy again error:', error);
    
    if (error.response && error.response.statusCode === 400) {
      try {
        await this.bot.sendMessage(chatId, '🔄 Please try again.');
      } catch (sendError) {
        console.log('Failed to send message:', sendError);
      }
    } else {
      try {
        await this.bot.sendMessage(chatId, '❌ Failed to purchase. Please try again.');
      } catch (sendError) {
        console.log('Failed to send error message:', sendError);
      }
    }
  }
}


// ✅ IMPROVED Cancel Handler
async handleCancelOrder(query) {
  const chatId = query.message.chat.id;
  const userId = query.from.id;
  const orderId = query.data.split('_')[1];

  try {
    console.log(`🔍 Cancel requested for order: ${orderId}`);
    
    const job = this.activeJobs.get(orderId);
    if (!job) {
      await this.bot.answerCallbackQuery(query.id, {
        text: '❌ Order not found or already completed'
      });
      return;
    }
    
    if (job.otpReceived) {
      await this.bot.answerCallbackQuery(query.id, {
        text: '❌ Cannot cancel - OTP already received',
        show_alert: true
      });
      return;
    }

    // ✅ Cancel process start
    job.cancelling = true;
    this.activeJobs.set(orderId, job);

    await this.bot.editMessageText(`🔄 <b>Cancelling Order...</b>\n\nPlease wait...`, {
      chat_id: chatId,
      message_id: query.message.message_id,
      parse_mode: 'HTML'
    });

    console.log(`🔍 Cancelling order ${orderId} with activation ${job.activationId}, provider: ${job.providerId}`);

    let cancelResult = await this.universalAPI.cancelOrder(job.activationId, job.providerId);
    
    console.log(`🔍 Cancel API Result:`, cancelResult);

    // ✅ Cleanup regardless of API result
    this.cleanupJob(orderId);
    await this.db.updateBalance(userId, job.price);
    await this.db.removeActiveOrder(orderId);
    await this.db.cancelOrder(orderId);

    // ✅ User notification based on API result
    if (cancelResult.success) {
      await this.notifier.orderCancelled({
        user_id: userId,
        service: job.serviceName,
        phone: job.phoneNumber,
        price: job.price,
        order_id: orderId
      }, 'User cancelled');

      const cancelSuccessText = `
✅ <b>Order Cancelled & Refunded</b>
📱 <b>Number:</b> <code>${job.phoneNumber}</code>
💰 <b>Refunded:</b> ₹${job.price}`;

      await this.bot.editMessageText(cancelSuccessText, {
        chat_id: chatId,
        message_id: query.message.message_id,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              { 
                text: `🔄 Buy ${job.serviceName} Again`, 
                callback_data: `buy_new_session`
              }
            ]
          ]
        }
      });
    } else {
      // ❌ API failed but we refunded locally
      await this.notifier.orderCancelled({
        user_id: userId,
        service: job.serviceName,
        phone: job.phoneNumber,
        price: job.price,
        order_id: orderId
      }, `User cancelled (API failed: ${cancelResult.error})`);

      const cancelPartialText = `
⚠️ <b>Order Cancelled (Refunded)</b>
📱 <b>Number:</b> <code>${job.phoneNumber}</code>
💰 <b>Refunded:</b> ₹${job.price}
📝 <b>Note:</b> API cancellation failed but amount refunded`;

      await this.bot.editMessageText(cancelPartialText, {
        chat_id: chatId,
        message_id: query.message.message_id,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [
              { 
                text: `🔄 Buy ${job.serviceName} Again`, 
                callback_data: `buy_new_session`
              }
            ]
          ]
        }
      });
    }

  } catch (error) {
    console.error('Cancel order error:', error);
    
    // ✅ Emergency cleanup on error
    const job = this.activeJobs.get(orderId);
    if (job) {
      this.cleanupJob(orderId);
      await this.db.updateBalance(userId, job.price);
      await this.db.removeActiveOrder(orderId);
      await this.db.cancelOrder(orderId);
    }

    await this.bot.editMessageText(
      `❌ <b>Cancellation Error</b>\n\nTechnical error occurred but amount refunded.\nPlease contact support if issue persists.`,
      {
        chat_id: chatId,
        message_id: query.message.message_id,
        parse_mode: 'HTML'
      }
    );
  }
}


cleanupJob(orderId) {
  const job = this.activeJobs.get(orderId);
  if (job) {
    if (job.interval) clearInterval(job.interval);
    if (job.cancelUpdateInterval) clearInterval(job.cancelUpdateInterval);
    if (job.otpCountdownInterval) clearInterval(job.otpCountdownInterval);
    if (job.countdownInterval) clearInterval(job.countdownInterval);
    this.activeJobs.delete(orderId);
  }
}

  async handleNewNumber(query) {
  const chatId = query.message.chat.id;
  const userId = query.from.id;
  const orderId = query.data.split('_')[2];

  try {
    const job = this.activeJobs.get(orderId);
    if (!job) {
      await this.bot.answerCallbackQuery(query.id, {
        text: '❌ Order not found or already completed'
      });
      return;
    }

    await this.bot.answerCallbackQuery(query.id, {
      text: '🔄 Requesting new number...'
    });

    console.log(`🔄 Requesting new number for order: ${orderId}, Activation: ${job.activationId}, Provider: ${job.providerId}`);
    const result = await this.universalAPI.buyNumber(
      job.serviceCode, 
      job.countryCode, 
      job.providerId
    );
    
    if (newNumberResult.success) {
      if (this.activeJobs.has(orderId)) {
        const jobData = this.activeJobs.get(orderId);
        if (jobData.interval) clearInterval(jobData.interval);
        if (jobData.cancelUpdateInterval) clearInterval(jobData.cancelUpdateInterval);
        this.activeJobs.delete(orderId);
      }

      const service = config.SERVICES[job.serviceCode];
      const servers = config.SERVICE_SERVERS[job.serviceCode] || config.SERVICE_SERVERS.DEFAULT;
      const server = servers[job.serverIndex];

      if (!service || !server) {
        throw new Error('Service not available');
      }

      const result = await this.firex.buyNumber(server.service, server.country);

      if (!result.success) {
        await this.bot.sendMessage(chatId, 
          `❌ Failed to get new number: ${result.error}\n\nYour original order is still active.`
        );
        return;
      }

      let formattedPhone = result.number;
      if (formattedPhone.startsWith('+91')) {
        formattedPhone = formattedPhone.substring(3);
      } else if (formattedPhone.startsWith('91') && formattedPhone.length === 12) {
        formattedPhone = formattedPhone.substring(2);
      }

      job.phoneNumber = formattedPhone;
      job.activationId = result.orderId;
      job.startTime = Date.now();
      job.otpReceived = false;
      job.lastOtp = null;

      await this.db.updateOrderNumber(orderId, formattedPhone);
      await this.db.updateOrderActivationId(orderId, result.orderId);

      const successText = `
🔄 <b>New Number Assigned!</b>

📱 <b>New Number:</b> <code>${formattedPhone}</code>
🛍️ <b>Service:</b> ${job.serviceName}
💰 <b>Price:</b> ₹${job.price}
🆔 <b>Order ID:</b> ${orderId}

⏰ <b>Time Limit:</b> 15 minutes
📩 <b>Waiting for SMS...</b>`;
      const initialKeyboard = {
        inline_keyboard: [
          [
            { text: '🔄 Check SMS', callback_data: `check_${orderId}` },
          ],
          [
            { text: '🔒 Cancel (02:00)', callback_data: 'cancel_locked' }
          ],
          [
            { 
              text: `🔄 Buy ${service.name} Again`, 
              url: `https://t.me/${(await this.bot.getMe()).username}?start=quick_${job.serviceCode}_${job.serverIndex}`
            }
          ],
          [
            { text: 'Main Menu', callback_data: 'main_menu' }
          ]
        ]
      };

      await this.bot.editMessageText(successText, {
        chat_id: chatId,
        message_id: query.message.message_id,
        parse_mode: 'HTML',
        reply_markup: initialKeyboard
      });

      this.startSMSChecking(orderId, result.orderId, userId, chatId, job.price, 
        query.message.message_id, formattedPhone, job.serviceName, job.serviceCode, 
        job.countryCode, job.serverName);

      await this.notifier.newNumberRequested({
        user_id: userId,
        service: job.serviceName,
        order_id: orderId
      }, formattedPhone);

    } else {
      await this.bot.answerCallbackQuery(query.id, {
        text: `❌ ${newNumberResult.error || 'Failed to get new number'}`,
        show_alert: true
      });
    }
  } catch (error) {
    console.error('New number error:', error);
    await this.bot.answerCallbackQuery(query.id, {
      text: '❌ Error requesting new number: ' + error.message
    });
  }
}

  async handleAdminCommand(msg) {
    const chatId = msg.chat.id;
    const userId = msg.from.id;

    if (userId !== config.ADMIN_ID) {
      await this.bot.sendMessage(chatId, '❌ Unauthorized access.');
      return;
    }

    await this.showAdminPanel(chatId);
  }

  async showAdminPanel(chatId, messageId = null) {
    const adminText = `
🛠️ <b>Admin Panel</b>

Welcome to the administration dashboard. Select an option below to manage the bot.
    `;
    const options = {
        parse_mode: 'HTML',
        reply_markup: this.getAdminKeyboard()
    };
    if (messageId) {
        await this.bot.editMessageText(adminText, {
            chat_id: chatId,
            message_id: messageId,
            ...options
        }).catch(() => this.bot.sendMessage(chatId, adminText, options));
    } else {
        await this.bot.sendMessage(chatId, adminText, options);
    }
  }

  async showAdminStats(chatId) {
    const totalUsers = await this.db.getTotalUsers();
    const totalRevenue = await this.db.getTotalRevenue();

    const statsText = `
📊 <b>Bot Statistics</b>

👥 <b>Total Users:</b> ${totalUsers}
💰 <b>Total Revenue:</b> ₹${this.payment.formatCurrency(totalRevenue)}

🕒 <b>Last Updated:</b> ${new Date().toLocaleString()}
    `;

    const keyboard = {
      inline_keyboard: [
        [{ text: '🔄 Refresh', callback_data: 'admin_stats' }],
        [{ text: 'Back to Admin', callback_data: 'admin_back' }]
      ]
    };

    await this.bot.sendMessage(chatId, statsText, {
      parse_mode: 'HTML',
      reply_markup: keyboard
    });
  }

  async showUserManagement(chatId) {
    const users = await this.db.getAllUsers(10);

    let usersText = `
🛡️ <b>User Management</b>

Recent users (latest 10):
    `;

    users.forEach((user, index) => {
      usersText += `\n${index + 1}. <b>${user.first_name || 'Unknown'}</b> (@${user.username || 'N/A'})\n`;
      usersText += `   🆔: <code>${user.user_id}</code> | 💳: ₹${user.balance}\n`;
    });

    const keyboard = {
      inline_keyboard: [
        [{ text: '🔍 Search User', callback_data: 'admin_user_search' }],
        [{ text: '📋 All Users', callback_data: 'admin_user_list' }],
        [{ text: 'Back to Admin', callback_data: 'admin_back' }]
      ]
    };

    await this.bot.sendMessage(chatId, usersText, {
      parse_mode: 'HTML',
      reply_markup: keyboard
    });
  }

  async showBalanceManagement(chatId) {
    const balanceText = `
💳 <b>Balance Management</b>

Manage user balances and deposits.
    `;

    const keyboard = {
      inline_keyboard: [
        [
          { text: 'Add Balance', callback_data: 'admin_deposit_start' },
          { text: 'Deduct Balance', callback_data: 'admin_deduct_start' }
        ],
        [
          { text: '📊 Balance Reports', callback_data: 'admin_balance_reports' }
        ],
        [{ text: 'Back to Admin', callback_data: 'admin_back' }]
      ]
    };

    await this.bot.sendMessage(chatId, balanceText, {
      parse_mode: 'HTML',
      reply_markup: keyboard
    });
  }

    async showTopDepositors(chatId, page = 0, messageId = null) {
        const limit = 5;
        const offset = page * limit;
        const { users, total } = await this.db.getTopDepositors(limit, offset);
        const totalPages = Math.ceil(total / limit);

        let text = `🏆 <b>Top Depositors (Page ${page + 1}/${totalPages})</b>\n\n`;

        if (users.length === 0) {
            text += 'No depositors found for this month.';
        } else {
            users.forEach((user, index) => {
                text += `${offset + index + 1}. <b>${user.first_name || 'Unknown'}</b> (@${user.username || 'N/A'})\n`;
                text += `   🆔: <code>${user.user_id}</code>\n   💰: <b>₹${this.payment.formatCurrency(user.total_deposit)}</b>\n\n`;
            });
        }

        const keyboard = this.createPaginationKeyboard(page, totalPages, 'admin_top_depositors');
        keyboard.inline_keyboard.push([{ text: 'Back', callback_data: 'admin_monthly' }]);

        const options = { parse_mode: 'HTML', reply_markup: keyboard };
        if(messageId){
            await this.bot.editMessageText(text, { chat_id: chatId, message_id: messageId, ...options });
        } else {
            await this.bot.sendMessage(chatId, text, options);
        }
    }

    async showAllDepositors(chatId, page = 0, messageId = null) {
        const limit = 5;
        const offset = page * limit;
        const { users, total } = await this.db.getAllDepositors(limit, offset);
        const totalPages = Math.ceil(total / limit);

        let text = `👥 <b>All Depositors (Page ${page + 1}/${totalPages})</b>\n\n`;

        if (users.length === 0) {
            text += 'No depositors found for this month.';
        } else {
            users.forEach((user, index) => {
                text += `${offset + index + 1}. <b>${user.first_name || 'Unknown'}</b> (@${user.username || 'N/A'})\n`;
                text += `   🆔: <code>${user.user_id}</code> | 💰: ₹${this.payment.formatCurrency(user.total_deposit)}\n\n`;
            });
        }

        const keyboard = this.createPaginationKeyboard(page, totalPages, 'admin_all_depositors');
        keyboard.inline_keyboard.push([{ text: 'Back', callback_data: 'admin_monthly' }]);

        const options = { parse_mode: 'HTML', reply_markup: keyboard };
         if(messageId){
            await this.bot.editMessageText(text, { chat_id: chatId, message_id: messageId, ...options });
        } else {
            await this.bot.sendMessage(chatId, text, options);
        }
    }


  async handleManualDeposit(chatId) {
    this.setUserState(config.ADMIN_ID, 'admin_awaiting_deposit_user');

    await this.bot.sendMessage(chatId, `
➕ <b>Manual Deposit</b>

Please enter the User ID to deposit balance to:
    `.trim(), {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Cancel', callback_data: 'admin_balance' }]
        ]
      }
    });
  }

  async handleAdminDepositUserInput(chatId, targetUserId) {
    try {
      const targetUser = await this.db.getUser(parseInt(targetUserId));

      if (!targetUser) {
        await this.bot.sendMessage(chatId, '❌ User not found.');
        return;
      }

      this.setUserState(config.ADMIN_ID, 'admin_awaiting_deposit_amount', { targetUserId: parseInt(targetUserId) });

      await this.bot.sendMessage(chatId, `
➕ <b>Manual Deposit</b>

👤 <b>User:</b> ${targetUser.first_name || 'Unknown'} (ID: ${targetUserId})
💳 <b>Current Balance:</b> ₹${this.payment.formatCurrency(targetUser.balance)}

Please enter the amount to deposit:
      `.trim(), {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Cancel', callback_data: 'admin_balance' }]
          ]
        }
      });

    } catch (error) {
      console.error('Admin deposit error:', error);
      await this.bot.sendMessage(chatId, '❌ Error processing deposit.');
    }
  }

  async handleAdminDepositAmountInput(chatId, amount) {
    try {
      const userState = this.getUserState(config.ADMIN_ID);
      const targetUserId = userState.data.targetUserId;

      const depositAmount = parseFloat(amount);

      if (isNaN(depositAmount) || depositAmount <= 0) {
        await this.bot.sendMessage(chatId, '❌ Please enter a valid amount.');
        return;
      }

      await this.db.updateBalance(targetUserId, depositAmount);
      await this.db.updateMonthlyDeposit(targetUserId, depositAmount);

      const targetUser = await this.db.getUser(targetUserId);
      const monthlyDeposit = await this.db.getMonthlyDeposit(targetUserId);

      await this.bot.sendMessage(chatId, `
✅ <b>Deposit Successful!</b>

👤 <b>User:</b> ${targetUser.first_name || 'Unknown'} (ID: ${targetUserId})
💰 <b>Amount:</b> ₹${depositAmount}
💳 <b>New Balance:</b> ₹${this.payment.formatCurrency(targetUser.balance)}

Deposit completed successfully.
      `.trim(), {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Back to Admin', callback_data: 'admin_back' }]
          ]
        }
      });

      this.clearUserState(config.ADMIN_ID);

      try {
        await this.bot.sendMessage(targetUserId, `
🎉 <b>Balance Added by Admin</b>

💰 <b>Amount:</b> ₹${depositAmount}
💳 <b>Your New Balance:</b> ₹${this.payment.formatCurrency(targetUser.balance)}

Balance added successfully by administrator.
        `.trim(), {
          parse_mode: 'HTML'
        });
      } catch (error) {
        console.error('Failed to notify user:', error);
      }

    } catch (error) {
      console.error('Admin deposit error:', error);
      await this.bot.sendMessage(chatId, '❌ Deposit failed. Please try again.');
    }
  }


async showDepositMenu(chatId, userId) {
  const user = await this.db.getUser(userId);
  const monthlyDeposit = await this.db.getMonthlyDeposit(userId);

  let depositText = `💳 Deposit

💰 Current Balance: ₹${this.payment.formatCurrency(user.balance)}
📥 Total Added: ₹${this.payment.formatCurrency(monthlyDeposit)}

Select amount:`;

  const keyboard = {
    inline_keyboard: [
      [
        { text: '₹10', callback_data: 'deposit_10' }
      ],
      [
        { text: '₹50', callback_data: 'deposit_50' }
      ],
      [
        { text: '₹100', callback_data: 'deposit_100' }
      ],
      [
        { text: '₹200', callback_data: 'deposit_200' }
      ],
      [
        { text: '₹500', callback_data: 'deposit_500' }
      ],
      [
        { text: 'Custom Amount', callback_data: 'deposit_custom' }
      ],
      [
        { text: 'Back', callback_data: 'main_menu' }
      ]
    ]
  };

  await this.bot.sendMessage(chatId, depositText, {
    parse_mode: 'HTML',
    reply_markup: keyboard
  });
}
   
async handleDepositAmount(query) {
  const chatId = query.message.chat.id;
  const userId = query.from.id;
  const messageId = query.message.message_id;

  if (query.data === 'deposit_custom') {
    this.setUserState(userId, 'awaiting_deposit_amount');
    await this.bot.deleteMessage(chatId, messageId);
    await this.bot.sendMessage(chatId, 
      '💵 <b>Custom Amount</b>\n\nEnter Amount:',
      {
        parse_mode: 'HTML',
        reply_markup: { keyboard: [[{ text: 'Back 🔄' }]], resize_keyboard: true }
      }
    );
    return;
  }
  const amount = parseInt(query.data.split('_')[1]);
  await this.bot.deleteMessage(chatId, messageId);
  await this.processAutoPayment(chatId, userId, amount);
}


async processAutoPayment(chatId, userId, amount, messageId = null) {
  try {
    if (!amount || isNaN(amount) || amount < config.MIN_DEPOSIT_AMOUNT) {
      await this.bot.sendMessage(chatId, `❌ Invalid amount. Minimum: ₹${config.MIN_DEPOSIT_AMOUNT}`);
      return;
    }

    if (!this.paytmGateway) {
      console.error('❌ paytmGateway not initialized!');
      await this.bot.sendMessage(chatId, '❌ Payment system unavailable.');
      return;
    }

    const orderId = this.paytmGateway.generateOrderId();
    console.log('💰 Order created:', orderId, 'Amount:', amount);

    const upiId = 'paytm.s10arna@pta';
    const upiName = 'GT VERIFIED';
    const paymentLink = `upi://pay?pa=${upiId}&pn=${encodeURIComponent(upiName)}&cu=INR&am=${amount}&mam=${amount}&tr=${orderId}&tn=${encodeURIComponent(upiName)}`;

    const requestId = await this.db.logTopupRequest(userId, amount, orderId, 'checking');

    let qrBuffer = null;
    try {
      qrBuffer = await this.payment.generateQRCode(paymentLink);
      console.log('✅ QR code generated');
    } catch (qrError) {
      console.error('QR generation failed:', qrError.message);
    }

    const paymentText = `📱 Payment Details\n\n💰 Amount: ₹${amount}\n\n⏰ Valid for: 5 minutes`.trim();

    // Delete previous message if exists
    if (messageId) {
      try { 
        await this.bot.deleteMessage(chatId, messageId); 
      } catch (e) {}
    }

    const keyboard = {
      inline_keyboard: [
        [
          { text: '❌ Cancel', callback_data: `pay_cancel_${orderId}` }
        ]
      ]
    };

    let qrMessageId;
    
    if (qrBuffer) {
      const qrMessage = await this.bot.sendPhoto(chatId, qrBuffer, {
        caption: paymentText,
        parse_mode: 'HTML',
        reply_markup: keyboard
      });
      qrMessageId = qrMessage.message_id;
      console.log('✅ Payment QR sent successfully');
    } else {
      const textMessage = await this.bot.sendMessage(chatId, 
        paymentText + `\n\n⚠️ <b>QR code generation failed</b>\n\nPlease try again or contact support.`,
        {
          parse_mode: 'HTML',
          reply_markup: keyboard
        }
      );
      qrMessageId = textMessage.message_id;
      console.log('⚠️ Payment sent without QR code');
    }

    // ✅ Pass the qrMessageId to verification function
    await this.startAutoPaymentVerification(orderId, userId, amount, chatId, requestId, qrMessageId);

  } catch (error) {
    console.error('❌ Payment error:', error.message);
    console.error('Stack:', error.stack);
    await this.bot.sendMessage(chatId, '❌ Error creating payment. Please try again.');
  }
}

async startAutoPaymentVerification(orderId, userId, amount, chatId, requestId, qrMessageId) {
  console.log(`🔄 Starting verification for ${orderId}, QR Message ID: ${qrMessageId}`);

  const onSuccess = async (verification) => {
    try {
      console.log(`✅ Payment verified for ${orderId}`);

      await this.db.updateTopupStatus(requestId, 'approved');
      await this.db.updateBalance(userId, amount);
      await this.db.updateMonthlyDeposit(userId, amount);

      const user = await this.db.getUser(userId);

      // ✅ Delete QR message first
      try {
        await this.bot.deleteMessage(chatId, qrMessageId);
        console.log('✅ QR message deleted for success case');
      } catch (deleteError) {
        console.log('⚠️ Could not delete QR message:', deleteError.message);
      }

      // ✅ Send success message
      await this.bot.sendMessage(chatId, `
✅ <b>Payment Verified!</b>

💰 <b>Amount:</b> ₹${amount}
💳 <b>New Balance:</b> ₹${this.payment.formatCurrency(user.balance)}

Your balance has been updated successfully! 🎉
      `.trim(), {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '🛒 Buy OTP', callback_data: 'all_services_0' }],
            [{ text: 'Main Menu', callback_data: 'main_menu' }]
          ]
        }
      });

    } catch (error) {
      console.error('❌ Success callback error:', error);
    }
  };

  const onTimeout = async () => {
    try {
      console.log(`⏰ Verification timeout for ${orderId}`);

      await this.db.updateTopupStatus(requestId, 'pending');

      // ✅ Delete QR message first
      try {
        await this.bot.deleteMessage(chatId, qrMessageId);
        console.log('✅ QR message deleted for timeout case');
      } catch (deleteError) {
        console.log('⚠️ Could not delete QR message:', deleteError.message);
      }

      // ✅ Send timeout message
      await this.bot.sendMessage(chatId, `
⏰ <b>Verification Alert</b>

💳 <b>Amount:</b> ₹${amount}

If not paid yet, you can try again.
      `.trim(), {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Try Again', callback_data: 'add_money_start' }],
            [{ text: 'Main Menu', callback_data: 'main_menu' }]
          ]
        }
      });

    } catch (error) {
      console.error(`❌ Timeout handling error:`, error);
    }
  };

  this.paytmGateway.startPaymentCheck(orderId, userId, amount, onSuccess, onTimeout);
}

async handleAutoPaymentCheck(query) {
  const orderId = query.data.split('_')[2];
  const chatId = query.message.chat.id;

  try {
    await this.bot.answerCallbackQuery(query.id, { text: '🔍 Checking...' });

    const statusResult = await this.paytmGateway.checkPaymentStatus(orderId);

    if (statusResult.success && statusResult.data) {
      const requestInfo = await this.db.getTopupRequestByUTR(orderId);
      
      if (!requestInfo) {
        await this.bot.sendMessage(chatId, '❌ Order not found.');
        return;
      }

      const verification = this.paytmGateway.verifyPaymentSuccess(
        statusResult.data,
        orderId,
        requestInfo.amount
      );

      if (verification.valid) {
        await this.bot.sendMessage(chatId, 
          `✅ <b>Payment Confirmed!</b>\n\nProcessing now...`,
          { parse_mode: 'HTML' }
        );
      } else {
        await this.bot.sendMessage(chatId, 
          `⏳ <b>Payment Pending</b>\n\nStatus: ${verification.reason}`,
          { parse_mode: 'HTML' }
        );
      }
    } else {
      await this.bot.sendMessage(chatId, 
        `⏳ <b>Payment Not Found Yet</b>\n\nPlease wait...`,
        { parse_mode: 'HTML' }
      );
    }

  } catch (error) {
    console.error('Check error:', error);
  }
}

async handleAutoPaymentCancel(query) {
  const orderId = query.data.split('_')[2];
  const chatId = query.message.chat.id;
  const userId = query.from.id;

  try {

    this.paytmGateway.stopPaymentCheck(orderId);


    const requestInfo = await this.db.getTopupRequestByUTR(orderId);
    if (requestInfo) {
      await this.db.updateTopupStatus(requestInfo.id, 'rejected');
    }

    await this.bot.editMessageText(
      `❌ <b>Payment Cancelled</b>\n\n🆔 Order ID: <code>${orderId}</code>`,
      {
        chat_id: chatId,
        message_id: query.message.message_id,
        parse_mode: 'HTML'
      }
    );

    await this.bot.answerCallbackQuery(query.id, { text: '✅ Cancelled' });

  } catch (error) {
    console.error('Cancel error:', error);
  }
}
  async processDepositPayment(chatId, userId, amount, messageId = null) {
    const depositId = `DEP${Date.now()}${Math.random().toString(36).substr(2, 5)}`.toUpperCase();
    const paymentNote = `${config.FIRE_OTP_NOTE_PREFIX}${depositId}`;
    const upiLink = this.payment.generateUPILink(amount, paymentNote);

    try {
      const qrBuffer = await this.payment.generateQRCode(upiLink);

      const paymentText = `
💰 <b>Payment Invoice</b>

💳 <b>Amount:</b> ₹${amount}
🆔 <b>Deposit ID:</b> <code>${depositId}</code>

<b>Payment Methods:</b>
1. Scan QR Code below
2. Manual UPI payment

<b>After payment, send your ${config.MIN_UTR_LENGTH}-digit UTR number here.</b>
      `;

      this.setUserState(userId, 'awaiting_utr', { amount, depositId });

      if (messageId) {
          try { await this.bot.deleteMessage(chatId, messageId); } catch(e){}
      }

      await this.bot.sendPhoto(chatId, qrBuffer, {
        caption: paymentText,
        parse_mode: 'HTML',
        reply_markup: this.getCancelKeyboard()
      });

    } catch (error) {
      console.error('QR code error:', error);
      const paymentText = `
💰 <b>Payment Request</b>

📱 <b>UPI ID:</b> <code>${config.UPI_ID}</code>
👤 <b>UPI Name:</b> ${config.UPI_NAME}
💳 <b>Amount:</b> ₹${amount}
🆔 <b>Deposit ID:</b> <code>${depositId}</code>
📝 <b>Note:</b> <code>${paymentNote}</code>

<b>UPI Link:</b> <code>${upiLink}</code>

<b>After payment, send your ${config.MIN_UTR_LENGTH}-digit UTR number here.</b>
      `;
      if (messageId) {
          try { await this.bot.deleteMessage(chatId, messageId); } catch(e){}
      }
      await this.bot.sendMessage(chatId, paymentText, {
        parse_mode: 'HTML',
        reply_markup: this.getCancelKeyboard()
      });
    }
  }

  async handleAdminApproval(query) {
    const chatId = query.message.chat.id;
    const [action, requestId] = query.data.split('_');

    console.log(`🔍 Debug: Admin approval called - Action: ${action}, RequestID: ${requestId}, ChatID: ${chatId}`);

    if (query.from.id !== config.ADMIN_ID) {
      console.log('❌ Unauthorized access attempt');
      await this.bot.answerCallbackQuery(query.id, { text: '❌ Unauthorized' });
      return;
    }

    try {
      console.log(`🔍 Debug: Fetching request info for ID: ${requestId}`);
      const requestInfo = await this.db.getTopupRequestInfo(requestId);
      
      if (!requestInfo) {
        console.log('❌ Request not found in database');
        await this.bot.editMessageText('❌ Request not found or already processed', {
          chat_id: chatId,
          message_id: query.message.message_id
        });
        return;
      }

      console.log(`🔍 Debug: Request found - User: ${requestInfo.user_id}, Amount: ${requestInfo.amount}, Status: ${requestInfo.status}`);

      if (requestInfo.status !== 'pending') {
        console.log(`❌ Request already processed - Status: ${requestInfo.status}`);
        await this.bot.editMessageText('❌ Request not found or already processed', {
          chat_id: chatId,
          message_id: query.message.message_id
        });
        return;
      }

      const { user_id, amount, utr } = requestInfo;

      console.log(`🔄 Processing ${action} for request ${requestId}, User: ${user_id}, Amount: ${amount}`);
      
      if (action === 'approve') {
        console.log(`✅ Approving deposit - User: ${user_id}, Amount: ${amount}`);
    
        const userBefore = await this.db.getUser(user_id);
        console.log(`🔍 Balance before: ₹${userBefore.balance}`);
        
        await this.db.updateBalance(user_id, amount);
        await this.db.updateTopupStatus(requestId, 'approved');
        
        const userAfter = await this.db.getUser(user_id);


        if (this.notifier) {
          await this.notifier.depositApproved({
            user_id: user_id,
            amount: amount,
            utr: utr
          }, userAfter.balance);
        }
        
        try {
          await this.bot.sendMessage(user_id, `
✅ <b>Deposit Approved</b>

💳 Amount: ₹${amount}
🔢 UTR: ${utr}
💰 New Balance: ₹${userAfter.balance}
🆔 Request ID: ${requestId}

Your balance has been updated! 🎉
          `.trim(), { parse_mode: 'HTML' });
        } catch (error) {
          console.error('User notification error:', error);
        }

        await this.bot.editMessageText(`✅ Approved deposit of ₹${amount} for user ${user_id}\n\n💰 New Balance: ₹${userAfter.balance}\n🆔 Request ID: ${requestId}`, {
          chat_id: chatId,
          message_id: query.message.message_id
        });

        await this.bot.answerCallbackQuery(query.id, { text: '✅ Deposit approved successfully!' });

      } else if (action === 'reject') {
        console.log(`❌ Rejecting deposit - User: ${user_id}, Amount: ${amount}`);
        
        await this.db.updateTopupStatus(requestId, 'rejected');

        if (this.notifier) {
          await this.notifier.depositRejected({
            user_id: user_id,
            amount: amount,
            utr: utr
          });
        }

        try {
          await this.bot.sendMessage(user_id, `
❌ <b>Deposit Rejected</b>

💳 Amount: ₹${amount}
🔢 UTR: ${utr}
🆔 Request ID: ${requestId}

Please contact admin for assistance.
          `.trim(), { parse_mode: 'HTML' });
        } catch (error) {
          console.error('User notification error:', error);
        }

        await this.bot.editMessageText(`❌ Rejected deposit of ₹${amount} for user ${user_id}\n🆔 Request ID: ${requestId}`, {
          chat_id: chatId,
          message_id: query.message.message_id
        });

        await this.bot.answerCallbackQuery(query.id, { text: '❌ Deposit rejected!' });
      }
    } catch (error) {
      console.error('Admin approval error:', error);
      await this.bot.editMessageText('❌ Error processing request: ' + error.message, {
        chat_id: chatId,
        message_id: query.message.message_id
      });
      await this.bot.answerCallbackQuery(query.id, { text: '❌ Error processing request' });
    }
  }

    async handleMessage(msg) {
    if (!msg.text || msg.text.startsWith('/')) return;

    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const text = msg.text.trim();
    const userState = this.getUserState(userId);

    if (text !== 'Back 🔄') {
    
  }
    if (text === '✅ Buy OTP') {
        return await this.showAllServices(chatId, userId, 0);
} 
else if (text === '💳 Add Money') {
    await this.showDepositMenu(chatId, userId);
}  
else if (text === 'ℹ️ Help') {
    await this.showHelp(chatId);
}

    else if (text === 'Back 🔄') {
      this.clearUserState(userId);
      await this.showMainMenu(chatId, userId);
    }
    else if (text === '📚 Statistics' && userId === config.ADMIN_ID) {
      await this.showAdminStats(chatId);
    }
    else if (text === '🛡️ User Management' && userId === config.ADMIN_ID) {
      await this.showUserManagement(chatId);
    }
    else if (text === '💳 Balance Management' && userId === config.ADMIN_ID) {
      await this.showBalanceManagement(chatId);
    }
    else if (text === '📢 Broadcast' && userId === config.ADMIN_ID) {
    await this.handleBroadcastCommand(msg);
    }
    else if (text === '⚙️ Settings' && userId === config.ADMIN_ID) {
      await this.bot.sendMessage(chatId, '⚙️ <b>Admin Settings</b>\n\nSettings panel coming soon...', { parse_mode: 'HTML' });
    }
    else if (text === 'Main Menu' && userId === config.ADMIN_ID) {
      await this.showMainMenu(chatId, userId);
    }
    else if (userState?.state === 'awaiting_custom_amount') {
      await this.handleCustomAmountInput(chatId, userId, text);
    }
    else if (userState?.state === 'awaiting_utr') {
      await this.handleUTRInput(chatId, userId, text, userState.data.amount, userState.data.depositId);
    }
    else if (userState?.state === 'awaiting_search') {
      await this.showSearchResults(chatId, userId, text);
    }
    else if (userState?.state === 'admin_awaiting_deposit_user') {
      await this.handleAdminDepositUserInput(chatId, text);
    }
    else if (userState?.state === 'admin_awaiting_deposit_amount') {
      await this.handleAdminDepositAmountInput(chatId, text);
    }
    else if (userState?.state === 'admin_awaiting_deduct_user') {
      await this.handleAdminDeductUserInput(chatId, text);
    }
    else if (userState?.state === 'admin_awaiting_deduct_amount') {
      await this.handleAdminDeductAmountInput(chatId, text);
    }
    else if (userState?.state === 'admin_awaiting_reset_user') {
      await this.handleAdminResetUserInput(chatId, text);
    }
    else if (userState?.state === 'admin_awaiting_set_user') {
      await this.handleAdminSetUserInput(chatId, text);
    }
    else if (userState?.state === 'admin_awaiting_set_amount') {
      await this.handleAdminSetAmountInput(chatId, text);
    }
    else if (userState?.state === 'admin_awaiting_broadcast') {
    await this.handleBroadcastMessageInput(chatId, text);
    }
    else if (userState?.state === 'admin_awaiting_search_user') {
      await this.handleAdminSearchUserInput(chatId, text);
    }
    
    
else if (userState?.state === 'awaiting_auto_amount') {
  await this.handleAutoAmountInput(chatId, userId, text);
}

else if (userState?.state === 'awaiting_deposit_amount') {
  await this.handleDepositAmountInput(chatId, userId, text);
}

    else {
      await this.handleSearchCommand(msg, text);
    }
  }
  
  
  async handleAutoAmountInput(chatId, userId, text) {
  try {
    const amount = parseInt(text);

    if (!this.payment.validateAmount(amount)) {
      await this.bot.sendMessage(chatId, 
        `❌ Invalid amount. Minimum: ₹${config.MIN_DEPOSIT_AMOUNT}`
      );
      return;
    }

    this.clearUserState(userId);
    await this.processAutoPayment(chatId, userId, amount);

  } catch (error) {
    await this.bot.sendMessage(chatId, '❌ Please enter a valid number');
  }
}

async handleDepositAmountInput(chatId, userId, text) {
  try {
    const amount = parseInt(text);

    if (!this.payment.validateAmount(amount)) {
      await this.bot.sendMessage(chatId, 
        `❌ Invalid amount. Minimum: ₹${config.MIN_DEPOSIT_AMOUNT}`
      );
      return;
    }

    this.clearUserState(userId);
    await this.processAutoPayment(chatId, userId, amount);

  } catch (error) {
    await this.bot.sendMessage(chatId, '❌ Please enter a valid number');
  }
}

    async handleAdminDeductUserInput(chatId, targetUserId) {
        try {
            const targetUser = await this.db.getUser(parseInt(targetUserId));
            if (!targetUser) {
                await this.bot.sendMessage(chatId, '❌ User not found.');
                return;
            }
            this.setUserState(config.ADMIN_ID, 'admin_awaiting_deduct_amount', { targetUserId: parseInt(targetUserId) });
            await this.bot.sendMessage(chatId, `
➖ <b>Deduct Balance</b>

👤 <b>User:</b> ${targetUser.first_name || 'Unknown'} (ID: ${targetUserId})
💳 <b>Current Balance:</b> ₹${this.payment.formatCurrency(targetUser.balance)}

Please enter the amount to deduct:
            `.trim(), { parse_mode: 'HTML' });
        } catch (error) {
            await this.bot.sendMessage(chatId, '❌ Error processing request.');
        }
    }

    async handleAdminDeductAmountInput(chatId, amount) {
        try {
            const userState = this.getUserState(config.ADMIN_ID);
            const targetUserId = userState.data.targetUserId;
            const deductAmount = parseFloat(amount);
            if (isNaN(deductAmount) || deductAmount <= 0) {
                await this.bot.sendMessage(chatId, '❌ Please enter a valid amount.');
                return;
            }
            await this.db.updateBalance(targetUserId, -deductAmount);
            const targetUser = await this.db.getUser(targetUserId);
            await this.bot.sendMessage(chatId, `
✅ <b>Deduction Successful!</b>

👤 <b>User:</b> ID ${targetUserId}
💰 <b>Amount Deducted:</b> ₹${deductAmount}
💳 <b>New Balance:</b> ₹${this.payment.formatCurrency(targetUser.balance)}
            `.trim(), { parse_mode: 'HTML' });
            this.clearUserState(config.ADMIN_ID);
            await this.bot.sendMessage(targetUserId, `
📢 <b>Balance Update</b>

An amount of ₹${deductAmount} has been deducted from your account by an administrator.
Your new balance is ₹${this.payment.formatCurrency(targetUser.balance)}.
            `.trim(), { parse_mode: 'HTML' }).catch(e => {});
        } catch (error) {
            await this.bot.sendMessage(chatId, '❌ Deduction failed.');
        }
    }

  async handleCustomAmountInput(chatId, userId, text) {
    try {
      const amount = parseInt(text);

      if (!this.payment.validateAmount(amount)) {
        await this.bot.sendMessage(chatId, `❌ Invalid amount. Minimum deposit is ₹${config.MIN_DEPOSIT_AMOUNT} and must be a whole number.`);
        return;
      }

      this.clearUserState(userId);
      await this.processDepositPayment(chatId, userId, amount);

    } catch (error) {
      await this.bot.sendMessage(chatId, '❌ Please enter a valid number');
    }
  }

  async showHelp(chatId) {
    const helpText = `ℹ️ HELP - How to Use

📱 STEP BY STEP:
1. Click "💳 Add Money" first
2. Add money via UPI
3. Then click "✅ Buy OTP"
4. Choose server
5. Get mobile number
6. Wait for OTP

📞 SUPPORT:
Contact admin for direct support.`;

      
    const inlineKeyboard = {
        inline_keyboard: [
            [
                { 
                    text: 'Cᴏɴᴛᴀᴄᴛ Sᴜᴘᴘᴏʀᴛ 📞', 
                    url: 'https://t.me/gt_verified' 
                }
            ]
        ]
    };

    await this.bot.sendMessage(chatId, helpText, {
        parse_mode: 'HTML',
        reply_markup: inlineKeyboard
    });
  }

  async handleBalance(msg) {
    const user = await this.db.getUser(msg.from.id);
    const monthlyDeposit = await this.db.getMonthlyDeposit(msg.from.id);

    let balanceText = `
💳 <b>Account Balance</b> 🇮🇳

🤖 <b>Your Balance:</b> ₹${this.payment.formatCurrency(user.balance)}`;

    await this.bot.sendMessage(msg.chat.id, balanceText.trim(), {
      parse_mode: 'HTML',
      reply_markup: this.getMainKeyboard()
    });
  }

  async handleAddMoney(msg) {
    await this.showDepositMenu(msg.chat.id, msg.from.id);
  }

async handleBroadcastCommand(msg) {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (userId !== config.ADMIN_ID) {
    await this.bot.sendMessage(chatId, '❌ Unauthorized access.');
    return;
  }

  this.setUserState(userId, 'admin_awaiting_broadcast');
  
  await this.bot.sendMessage(chatId, `
📢 <b>Broadcast Message</b>

Please enter your broadcast message:

<b>Formatting:</b>
• Use HTML formatting
• Maximum 4096 characters
• Supports emojis

<b>Available tags:</b>
• <code>{name}</code> - User's first name
• <code>{username}</code> - User's username
• <code>{user_id}</code> - User ID
• <code>{balance}</code> - User's balance
  `.trim(), {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{ text: '❌ Cancel', callback_data: 'admin_back' }]
      ]
    }
  });
}

async handleBroadcastCallback(query) {
  const chatId = query.message.chat.id;
  const userId = query.from.id;
  const data = query.data;

  if (userId !== config.ADMIN_ID) {
    await this.bot.answerCallbackQuery(query.id, { text: '❌ Unauthorized' });
    return;
  }

  if (data === 'broadcast_confirm') {
    await this.sendBroadcastToAllUsers(chatId, query.message.message_id);
  } else if (data === 'broadcast_cancel') {
    await this.bot.editMessageText('❌ Broadcast cancelled.', {
      chat_id: chatId,
      message_id: query.message.message_id
    });
    this.clearUserState(userId);
  }
}

async handleBroadcastMessageInput(chatId, message) {
  try {
    if (message.length > 4096) {
      await this.bot.sendMessage(chatId, '❌ Message too long. Maximum 4096 characters allowed.');
      return;
    }

    this.setUserState(config.ADMIN_ID, 'admin_broadcast_ready', { message });

    const previewMessage = `
📢 <b>Broadcast Preview</b>

${message}

────────────────
<b>This message will be sent to all users.</b>

Confirm broadcast?
    `.trim();

    await this.bot.sendMessage(chatId, previewMessage, {
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Send Broadcast', callback_data: 'broadcast_confirm' },
            { text: '❌ Cancel', callback_data: 'broadcast_cancel' }
          ]
        ]
      }
    });

  } catch (error) {
    console.error('Broadcast input error:', error);
    await this.bot.sendMessage(chatId, '❌ Error processing broadcast message.');
  }
}

async sendBroadcastToAllUsers(adminChatId, messageId) {
  try {
    const userState = this.getUserState(config.ADMIN_ID);
    if (!userState || !userState.data.message) {
      await this.bot.editMessageText('❌ Broadcast session expired.', {
        chat_id: adminChatId,
        message_id: messageId
      });
      return;
    }

    const broadcastMessage = userState.data.message;
    
   
    const users = await this.db.getAllUsers(10000);

    await this.bot.editMessageText('🔄 <b>Sending Broadcast...</b>\n\n⏳ Please wait, this may take a while.', {
      chat_id: adminChatId,
      message_id: messageId,
      parse_mode: 'HTML'
    });

    let successCount = 0;
    let failCount = 0;
    const totalUsers = users.length;

    for (let i = 0; i < users.length; i++) {
      const user = users[i];
      
      try {

        let personalizedMessage = broadcastMessage
          .replace(/{name}/g, user.first_name || 'User')
          .replace(/{username}/g, user.username ? `@${user.username}` : 'N/A')
          .replace(/{user_id}/g, user.user_id)
          .replace(/{balance}/g, user.balance || '0');

        await this.bot.sendMessage(user.user_id, personalizedMessage, {
          parse_mode: 'HTML'
        });
        
        successCount++;
        
  
        if (i % 10 === 0) {
          await this.bot.editMessageText(
            `🔄 <b>Sending Broadcast...</b>\n\n` +
            `📊 Progress: ${i + 1}/${totalUsers}\n` +
            `✅ Success: ${successCount}\n` +
            `❌ Failed: ${failCount}`,
            {
              chat_id: adminChatId,
              message_id: messageId,
              parse_mode: 'HTML'
            }
          );
        }
    
        await new Promise(resolve => setTimeout(resolve, 100));
        
      } catch (error) {
        console.error(`Failed to send to user ${user.user_id}:`, error.message);
        failCount++;
      }
    }

    const resultMessage = `
✅ <b>Broadcast Completed!</b>

📊 <b>Results:</b>
• Total Users: ${totalUsers}
• ✅ Success: ${successCount}
• ❌ Failed: ${failCount}
• 📈 Success Rate: ${((successCount / totalUsers) * 100).toFixed(1)}%

⏰ Completed at: ${new Date().toLocaleString()}
    `.trim();

    await this.bot.editMessageText(resultMessage, {
      chat_id: adminChatId,
      message_id: messageId,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Back to Admin', callback_data: 'admin_back' }]
        ]
      }
    });

    this.clearUserState(config.ADMIN_ID);

  } catch (error) {
    console.error('Broadcast error:', error);
    await this.bot.editMessageText('❌ Broadcast failed: ' + error.message, {
      chat_id: adminChatId,
      message_id: messageId
    });
  }
}

  cleanup() {
      for (const [orderId, job] of this.activeJobs) {
      if (job.interval) {
        clearInterval(job.interval);
      }
      if (job.cancelUpdateInterval) {
        clearInterval(job.cancelUpdateInterval);
      }
    }
  }
}

const bot = new OTPBot();
const PORT = process.env.PORT || 3000;
const http = require('http');
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Fire OTP Bot is running!');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Server is running on port ${PORT}`);
});


process.on('SIGINT', () => {
  console.log('🛑 Shutting down bot gracefully...');
  bot.cleanup();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('🛑 Shutting down bot gracefully...');
  bot.cleanup();
  process.exit(0);
});

process.on('unhandledRejection', (error) => {
  console.error('Unhandled Promise Rejection:', error);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);

});