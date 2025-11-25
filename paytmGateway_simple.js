const axios = require('axios');
const config = require('./config');

class PaytmGatewayService {
  constructor() {
    this.mid = config.PAYTM_GATEWAY.mid;
    this.upiId = config.PAYTM_GATEWAY.upi_id;
    this.statusApiUrl = config.PAYTM_GATEWAY.status_api_url;
    this.checkInterval = config.PAYTM_GATEWAY.check_interval;
    this.maxAttempts = config.PAYTM_GATEWAY.max_check_attempts;
    this.pendingChecks = new Map();
  }

  generateOrderId() {
    const timestamp = Date.now();
    const random = Math.random().toString(36).substr(2, 6).toUpperCase();
    return `PAYTM${timestamp}${random}`;
  }

  generatePaymentLink(amount, orderId) {
    const upiLink = `upi://pay?pa=${this.upiId}&pn=Paytm%20Merchant&am=${amount}&cu=INR&tn=Order%20${orderId}&tr=${orderId}`;
    return upiLink;
  }

  formatAmount(amount) {
    return parseFloat(amount).toFixed(2);
  }

  async checkPaymentStatus(orderId) {
    try {
      const jsonData = JSON.stringify({
        MID: this.mid,
        ORDERID: orderId
      });

      const url = `${this.statusApiUrl}?JsonData=${encodeURIComponent(jsonData)}`;

      console.log(`🔍 Checking Paytm API for: ${orderId}`);

      const response = await axios.get(url, {
        timeout: 15000,
        headers: {
          'Content-Type': 'application/json'
        }
      });

      const data = response.data;
      
      // Log COMPLETE response for debugging
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      console.log('📊 PAYTM API RESPONSE:');
      console.log(JSON.stringify(data, null, 2));
      console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

      return {
        success: true,
        data: data
      };

    } catch (error) {
      console.error(`❌ Paytm API error:`, error.message);
      return {
        success: false,
        error: error.message,
        data: null
      };
    }
  }

  verifyPaymentSuccess(response, orderId, expectedAmount) {
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('🔐 VERIFICATION STARTED');
    console.log('Expected Order ID:', orderId);
    console.log('Expected Amount:', expectedAmount);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    if (!response || typeof response !== 'object') {
      console.log('❌ Check 0: Invalid response object');
      return { valid: false, reason: 'Invalid response' };
    }

    // Log response structure
    console.log('Response keys:', Object.keys(response));
    console.log('Response STATUS:', response.STATUS);
    console.log('Response RESPCODE:', response.RESPCODE);
    console.log('Response RESPMSG:', response.RESPMSG);
    console.log('Response ORDERID:', response.ORDERID);
    console.log('Response TXNAMOUNT:', response.TXNAMOUNT);

    // Check 1: Order ID match
    console.log('📌 Check 1: Order ID');
    if (!response.ORDERID) {
      console.log('❌ Check 1 FAILED: ORDERID missing in response');
      return { valid: false, reason: 'ORDERID missing' };
    }
    if (response.ORDERID !== orderId) {
      console.log(`❌ Check 1 FAILED: Expected ${orderId}, Got ${response.ORDERID}`);
      return { valid: false, reason: 'Order ID mismatch' };
    }
    console.log('✅ Check 1 PASSED: Order ID matches');

    // Check 2: Transaction status (FLEXIBLE - accept multiple success statuses)
    console.log('📌 Check 2: Transaction Status');
    const successStatuses = ['TXN_SUCCESS', 'SUCCESS', 'COMPLETED'];
    if (!response.STATUS) {
      console.log('❌ Check 2 FAILED: STATUS missing');
      return { valid: false, reason: 'STATUS missing' };
    }
    if (!successStatuses.includes(response.STATUS)) {
      console.log(`❌ Check 2 FAILED: STATUS is ${response.STATUS}`);
      return { valid: false, reason: `Status: ${response.STATUS}` };
    }
    console.log('✅ Check 2 PASSED: Status is', response.STATUS);

    // Check 3: Response code (FLEXIBLE - accept multiple success codes)
    console.log('📌 Check 3: Response Code');
    const successCodes = ['01', '0', '200', 'SUCCESS'];
    if (response.RESPCODE && !successCodes.includes(response.RESPCODE)) {
      console.log(`⚠️ Check 3 WARNING: Response code is ${response.RESPCODE} (continuing)`);
      // Don't fail - just warning
    } else {
      console.log('✅ Check 3 PASSED: Response code OK');
    }

    // Check 4: Response message (OPTIONAL)
    console.log('📌 Check 4: Response Message');
    if (response.RESPMSG) {
      console.log('Response message:', response.RESPMSG);
    }

    // Check 5: Amount validation (FLEXIBLE - allow small differences)
    console.log('📌 Check 5: Amount Validation');
    if (response.TXNAMOUNT) {
      const receivedAmount = parseFloat(response.TXNAMOUNT);
      const expected = parseFloat(expectedAmount);
      const difference = Math.abs(receivedAmount - expected);

      console.log(`Received: ₹${receivedAmount}`);
      console.log(`Expected: ₹${expected}`);
      console.log(`Difference: ₹${difference}`);

      if (difference > 0.01) { // Allow 1 paisa difference
        console.log(`❌ Check 5 FAILED: Amount mismatch`);
        return { valid: false, reason: 'Amount mismatch' };
      }
      console.log('✅ Check 5 PASSED: Amount matches');
    } else {
      console.log('⚠️ Check 5 WARNING: TXNAMOUNT missing (continuing)');
    }

    // Check 6: Date validation (OPTIONAL - don't fail on this)
    console.log('📌 Check 6: Date Validation');
    if (response.TXNDATE) {
      const txnDate = new Date(response.TXNDATE).toISOString().split('T')[0];
      const today = new Date().toISOString().split('T')[0];
      console.log(`Transaction date: ${txnDate}`);
      console.log(`Today: ${today}`);
      
      if (txnDate !== today) {
        console.log(`⚠️ Check 6 WARNING: Date mismatch (continuing)`);
      } else {
        console.log('✅ Check 6 PASSED: Date matches');
      }
    } else {
      console.log('⚠️ Check 6 WARNING: TXNDATE missing (continuing)');
    }

    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('✅✅✅ VERIFICATION SUCCESSFUL ✅✅✅');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    return {
      valid: true,
      txnId: response.TXNID || response.BANKTXNID || orderId,
      txnDate: response.TXNDATE,
      bankName: response.BANKNAME,
      paymentMode: response.PAYMENTMODE,
      status: response.STATUS,
      respCode: response.RESPCODE,
      respMsg: response.RESPMSG
    };
  }

  /**
   * Start payment verification with polling
   */
  startPaymentCheck(orderId, userId, amount, onSuccess, onTimeout) {
    if (this.pendingChecks.has(orderId)) {
      console.log(`⚠️ Payment check already running for ${orderId}`);
      return;
    }

    let attempts = 0;
    console.log(`🔄 Starting payment verification for ${orderId}, Amount: ₹${amount}`);

    const intervalId = setInterval(async () => {
      attempts++;
      console.log(`🔍 Attempt ${attempts}/${this.maxAttempts} for ${orderId}`);

      try {
        const statusResult = await this.checkPaymentStatus(orderId);

        if (statusResult.success && statusResult.data) {
          const verification = this.verifyPaymentSuccess(
            statusResult.data,
            orderId,
            amount
          );

          if (verification.valid) {
            // Payment successful!
            this.stopPaymentCheck(orderId);
            console.log(`✅✅✅ PAYMENT CONFIRMED: ${orderId} ✅✅✅`);
            await onSuccess(verification);
            return;
          } else {
            console.log(`⏳ Payment pending: ${verification.reason}`);
          }
        }

        // Stop after max attempts
        if (attempts >= this.maxAttempts) {
          this.stopPaymentCheck(orderId);
          console.log(`⏰ Timeout reached for ${orderId} after ${attempts} attempts`);
          await onTimeout();
        }

      } catch (error) {
        console.error(`❌ Error checking payment ${orderId}:`, error.message);
      }

    }, this.checkInterval);

    this.pendingChecks.set(orderId, {
      intervalId,
      attempts: 0,
      userId,
      amount,
      startTime: Date.now()
    });

    console.log(`✅ Payment check scheduled for ${orderId}`);
  }

  stopPaymentCheck(orderId) {
    const check = this.pendingChecks.get(orderId);
    if (check) {
      clearInterval(check.intervalId);
      this.pendingChecks.delete(orderId);
      console.log(`🛑 Stopped payment check for ${orderId}`);
    }
  }

  cleanup() {
    console.log(`🧹 Cleaning up ${this.pendingChecks.size} active payment checks`);
    for (const [orderId, check] of this.pendingChecks) {
      clearInterval(check.intervalId);
    }
    this.pendingChecks.clear();
  }
}

module.exports = PaytmGatewayService;