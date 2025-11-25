const QRCode = require('qrcode');
const config = require('./config');

class PaymentService {
  generateUPILink(amount, note) {
    const cleanNote = note.replace(/[^A-Za-z0-9x_.]/g, '').replace(/\./g, '_');
    return `upi://pay?pa=${config.UPI_ID}&pn=${encodeURIComponent(config.UPI_NAME)}&am=${amount}&cu=INR&tn=${cleanNote}`;
  }

  async generateQRCode(upiLink) {
    try {
      const qrBuffer = await QRCode.toBuffer(upiLink, {
        width: 300,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#FFFFFF'
        }
      });
      return qrBuffer;
    } catch (error) {
      console.error('QR Code generation error:', error);
      throw new Error('Failed to generate QR code');
    }
  }

  formatCurrency(amount) {
  try {
    const num = typeof amount === 'string' ? parseFloat(amount) : amount;
    if (isNaN(num)) return '0.00';
    return new Intl.NumberFormat('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(num);
  } catch (error) {
    console.error('Format currency error:', error);
    return '0.00'; // Fallback
  }
}

  validateUTR(utr) {
    return utr.length >= config.MIN_UTR_LENGTH && /^\d+$/.test(utr);
  }


  validateAmount(amount) {
    return !isNaN(amount) && amount >= config.MIN_DEPOSIT_AMOUNT && amount === Math.floor(amount);
  }
}

module.exports = PaymentService;