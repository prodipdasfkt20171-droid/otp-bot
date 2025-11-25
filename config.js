require('dotenv').config();

const validateEnv = () => {
  const required = [
    'BOT_TOKEN',
    'NOTIFICATION_BOT_TOKEN', 
    'NOTIFICATION_CHAT_ID',
    'CHANNEL_ID',
    'CHANNEL_LINK',
    'UPI_ID',
    'UPI_NAME',
    'ADMIN_ID',
    'MIN_UTR_LENGTH',
    'FIRE_OTP_NOTE_PREFIX',
    'MIN_DEPOSIT_AMOUNT',
    'FIREX_BASE_URL',
    'FIREX_API_KEY',
    'SMSINDIA_BASE_URL',
    'SMSINDIA_API_KEY'
  ];

  const missing = required.filter(key => !process.env[key]);
  
  if (missing.length > 0) {
    console.error('Missing required environment variables:', missing);
    console.log('Please check your .env file');
    process.exit(1);
  }
};

validateEnv();

const API_PROVIDERS = {
  "1": {
    name: "FirexOTP",
    base_url: process.env.FIREX_BASE_URL,
    api_key: process.env.FIREX_API_KEY,
    headers: {},
    cancel_status_code: 8,
    needsOperator: false
  },
  "2": {
    name: "SMSINDIA", 
    base_url: process.env.SMSINDIA_BASE_URL,
    api_key: process.env.SMSINDIA_API_KEY,
    headers: {},
    cancel_status_code: 8,
    needsOperator: true
  }
};

module.exports = {
  BOT_TOKEN: process.env.BOT_TOKEN,
  NOTIFICATION_BOT_TOKEN: process.env.NOTIFICATION_BOT_TOKEN,
  NOTIFICATION_CHAT_ID: process.env.NOTIFICATION_CHAT_ID,
  API_PROVIDERS: API_PROVIDERS,

  CHANNEL_ID: process.env.CHANNEL_ID,
  CHANNEL_LINK: process.env.CHANNEL_LINK,

  UPI_ID: process.env.UPI_ID,
  UPI_NAME: process.env.UPI_NAME,
  ADMIN_ID: parseInt(process.env.ADMIN_ID) || 0,
  MIN_UTR_LENGTH: parseInt(process.env.MIN_UTR_LENGTH) || 10,
  FIRE_OTP_NOTE_PREFIX: process.env.FIRE_OTP_NOTE_PREFIX || 'FIRE',
  MIN_DEPOSIT_AMOUNT: parseInt(process.env.MIN_DEPOSIT_AMOUNT) || 100,

  BROADCAST_SETTINGS: {
    enabled: true,
    max_message_length: 4096,
    allowed_formats: ['text', 'photo', 'document']

  },
PAYTM_GATEWAY: {
  enabled: true,
  mid: process.env.PAYTM_MID,
  upi_id: process.env.PAYTM_UPI,
  status_api_url: process.env.PAYTM_STATUS_API,
  check_interval: 1000,
  max_check_attempts: 300
  },
  SERVICES: {
    "SHEIN": { 
      name: "SHEIN", 
      price: 8.44, 
      command: "/find_SHEIN" 
    }
  },

  SERVICE_SERVERS: {
    "SHEIN": [
      {
        "name": "Server 1",
        "success": "92%",
        "price": 7.42,
        "time": "5-10 sec",
        "country": "22",
        "service": "hzi",
        "apiprovider": "2",
        "operator": "10"
      },
      {
      "name": "Server 2",
      "success": "92%", 
      "price": 8.44,
      "time": "5-10 sec",
      "country": "58",
      "service": "shein",
      "apiprovider": "1",
    }
    ]
  }
};