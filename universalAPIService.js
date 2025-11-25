const axios = require('axios');
const config = require('./config');

class UniversalAPIService {
  constructor() {
    this.providers = config.API_PROVIDERS;
    console.log('🔧 API Providers loaded:', Object.keys(this.providers));
  }

  getProvider(providerId) {
    const provider = this.providers[providerId];
    if (!provider) {
      console.error(`❌ Provider ${providerId} not found in available providers:`, Object.keys(this.providers));
    }
    return provider;
  }

  // ✅ IMPROVED: Ab operator parameter bhi accept karega
  async buyNumber(serviceCode, countryCode, providerId, operator = null) {
    try {
      console.log(`🔄 Buying number: Service=${serviceCode}, Country=${countryCode}, Provider=${providerId}, Operator=${operator}`);
      
      const provider = this.getProvider(providerId);
      if (!provider) {
        return { success: false, error: `Provider ${providerId} not found` };
      }

      console.log(`🔄 Using ${provider.name} for purchase`);

      // ✅ Check if provider needs operator parameter
      const needsOperator = provider.needsOperator || false;

      switch(providerId) {
        case "1": // FirexOTP
          return await this.firexBuyNumber(serviceCode, countryCode, provider);
        
        case "2": // NEWAPI
        case "3": // NEW2  
        case "4": // NEW3
        case "5": // NEW4
        case "6": // NEW5
          return await this.newapiBuyNumber(serviceCode, countryCode, provider, operator, needsOperator);
        
        default:
          console.log(`⚠️ Unknown provider ${providerId}, using FirexOTP as default`);
          return await this.firexBuyNumber(serviceCode, countryCode, provider);
      }
    } catch (error) {
      console.error(`❌ Buy number error for provider ${providerId}:`, error);
      return { success: false, error: error.message };
    }
  }

  // 🔥 FirexOTP uses SMS-Activate API Format (no operator needed)
  async firexBuyNumber(serviceCode, countryCode, provider) {
    try {
      console.log(`🔍 FirexOTP API Call:`, {
        url: provider.base_url,
        api_key: provider.api_key ? '***' + provider.api_key.slice(-4) : 'MISSING',
        service: serviceCode,
        country: countryCode
      });

      const response = await axios.get(provider.base_url, {
        params: {
          api_key: provider.api_key,
          action: 'getNumber',
          service: serviceCode,
          country: countryCode
        },
        timeout: 30000
      });

      console.log(`📥 FirexOTP Raw Response:`, response.data);
      return this.parseBuyResponse(response.data, provider.name);
      
    } catch (error) {
      console.error('❌ FirexOTP API Exception:', error.response?.data || error.message);
      return { 
        success: false, 
        error: error.response?.data || error.message 
      };
    }
  }

  // 🔥 ALL NEW APIs WITH OPERATOR SUPPORT
  async newapiBuyNumber(serviceCode, countryCode, provider, operator = null, needsOperator = false) {
    try {
      const params = {
        api_key: provider.api_key,
        action: 'getNumber',
        service: serviceCode,
        country: countryCode
      };

      // ✅ Add operator parameter if needed
      if (needsOperator && operator) {
        params.operator = operator;
      }

      console.log(`🔍 ${provider.name} API Call:`, {
        url: provider.base_url,
        api_key: provider.api_key ? '***' + provider.api_key.slice(-4) : 'MISSING',
        service: serviceCode,
        country: countryCode,
        operator: operator,
        needsOperator: needsOperator
      });

      const response = await axios.get(provider.base_url, {
        params: params,
        timeout: 30000
      });

      console.log(`📥 ${provider.name} Raw Response:`, response.data);
      return this.parseBuyResponse(response.data, provider.name);

    } catch (error) {
      console.error(`❌ ${provider.name} API Exception:`, error.response?.data || error.message);
      return { 
        success: false, 
        error: error.response?.data || error.message 
      };
    }
  }

  // ✅ COMMON RESPONSE PARSER
  parseBuyResponse(responseData, providerName) {
    const responseText = responseData.toString();
    
    if (responseText.includes('ACCESS_NUMBER')) {
      const parts = responseText.split(':');
      if (parts.length >= 3) {
        return {
          success: true,
          number: parts[2],
          orderId: parts[1],
          provider: providerName
        };
      }
    }
    
    // Handle errors
    if (responseText.includes('NO_NUMBERS')) {
      return { success: false, error: 'No numbers available for this service' };
    }
    if (responseText.includes('NO_BALANCE')) {
      return { success: false, error: `Insufficient balance in ${providerName} account` };
    }
    if (responseText.includes('WRONG_SERVICE')) {
      return { success: false, error: 'Invalid service code' };
    }
    if (responseText.includes('WRONG_OPERATOR')) {
      return { success: false, error: 'Invalid operator for this service' };
    }
    
    return { success: false, error: responseText || 'Unknown API error' };
  }

  // ✅ Rest of the methods remain same as before...
  // checkOrder, cancelOrder, setOrderStatus, etc.

  async checkOrder(orderId, providerId) {
    try {
      console.log(`🔍 Checking order: ${orderId}, Provider: ${providerId}`);
      
      const provider = this.getProvider(providerId);
      if (!provider) {
        return { success: false, error: `Provider ${providerId} not found` };
      }

      switch(providerId) {
        case "1": // FirexOTP
          return await this.firexCheckOrder(orderId, provider);
        
        case "2": // NEWAPI
        case "3": // NEW2
        case "4": // NEW3
        case "5": // NEW4
        case "6": // NEW5
          return await this.newapiCheckOrder(orderId, provider);
        
        default:
          console.log(`⚠️ Unknown provider ${providerId} for check, using FirexOTP`);
          return await this.firexCheckOrder(orderId, provider);
      }
    } catch (error) {
      console.error(`❌ Check order error for provider ${providerId}:`, error);
      return { success: false, error: error.message };
    }
  }

  // 🔥 FirexOTP Check Order
  async firexCheckOrder(orderId, provider) {
    try {
      const response = await axios.get(provider.base_url, {
        params: {
          api_key: provider.api_key,
          action: 'getStatus',
          id: orderId
        },
        timeout: 30000
      });

      console.log(`📥 FirexOTP Status Response:`, response.data);

      const responseText = response.data.toString();

      if (responseText.includes('STATUS_READY') || responseText.includes('STATUS_OK')) {
      const parts = responseText.split(':');
      let code = parts[1];   
      return {
        success: true,
        status: 'SUCCESS',
        code: code,
        number: ''
      };
    }
      
      if (responseText.includes('STATUS_WAIT') || responseText.includes('TRY_AGAIN')) {
        return {
          success: true,
          status: 'PENDING',
          code: null,
          number: ''
        };
      }
      
      if (responseText.includes('STATUS_CANCEL')) {
        return {
          success: true,
          status: 'CANCELLED',
          code: null,
          number: ''
        };
      }

      return { 
        success: true, 
        status: 'PENDING', 
        code: null,
        number: ''
      };

    } catch (error) {
      console.error('❌ FirexOTP check order error:', error);
      return { 
        success: false, 
        error: error.response?.data || error.message 
      };
    }
  }

  // 🔥 ALL NEW APIs CHECK ORDER
  async newapiCheckOrder(orderId, provider) {
    try {
      const response = await axios.get(provider.base_url, {
        params: {
          api_key: provider.api_key,
          action: 'getStatus',
          id: orderId
        },
        timeout: 30000
      });

      console.log(`📥 ${provider.name} Status Response:`, response.data);

      const responseText = response.data.toString();

      if (responseText.includes('STATUS_READY') || responseText.includes('STATUS_OK')) {
        const parts = responseText.split(':');
        return {
          success: true,
          status: 'SUCCESS',
          code: parts[1],
          number: ''
        };
      }
      
      if (responseText.includes('STATUS_WAIT') || responseText.includes('TRY_AGAIN')) {
        return {
          success: true,
          status: 'PENDING',
          code: null,
          number: ''
        };
      }
      
      if (responseText.includes('STATUS_CANCEL')) {
        return {
          success: true,
          status: 'CANCELLED',
          code: null,
          number: ''
        };
      }

      return { 
        success: true, 
        status: 'PENDING', 
        code: null,
        number: ''
      };

    } catch (error) {
      console.error(`❌ ${provider.name} check order error:`, error);
      return { 
        success: false, 
        error: error.response?.data || error.message 
      };
    }
  }

  async cancelOrder(orderId, providerId) {
    try {
      console.log(`🔄 Cancelling order: ${orderId}, Provider: ${providerId}`);
      
      const provider = this.getProvider(providerId);
      if (!provider) {
        console.error(`❌ Provider ${providerId} not found for cancellation`);
        return { success: false, error: `Provider ${providerId} not found` };
      }

      console.log(`✅ Found provider: ${provider.name} for cancellation`);

      switch(providerId) {
        case "1": // FirexOTP
          return await this.firexCancelOrder(orderId, provider);
        
        case "2": // NEWAPI
        case "3": // NEW2
        case "4": // NEW3
        case "5": // NEW4
        case "6": // NEW5
          return await this.newapiCancelOrder(orderId, provider);
        
        default:
          console.log(`⚠️ Unknown provider ${providerId} for cancel, using FirexOTP`);
          return await this.firexCancelOrder(orderId, provider);
      }
    } catch (error) {
      console.error(`❌ Cancel order error for provider ${providerId}:`, error);
      return { success: false, error: error.message };
    }
  }

  // 🔥 FirexOTP Cancel Method
  async firexCancelOrder(orderId, provider) {
    try {
      console.log(`🔍 FirexOTP Cancel Request:`, {
        url: provider.base_url,
        api_key: provider.api_key ? '***' + provider.api_key.slice(-4) : 'MISSING',
        action: 'setStatus',
        id: orderId,
        status: provider.cancel_status_code || 8
      });

      const response = await axios.get(provider.base_url, {
        params: {
          api_key: provider.api_key,
          action: 'setStatus',
          id: orderId,
          status: provider.cancel_status_code || 8
        },
        timeout: 30000
      });

      console.log(`📥 FirexOTP Cancel Raw Response:`, response.data);

      const responseText = response.data.toString();
      
      if (responseText.includes('ACCESS_CANCEL') || 
          responseText.includes('ACCESS_READY') ||
          responseText.includes('STATUS_CANCEL')) {
        console.log('✅ FirexOTP Number Successfully Cancelled');
        return { success: true };
      }
      
      if (responseText.includes('ERROR')) {
        console.log('❌ FirexOTP Cancel Error:', responseText);
        return { 
          success: false, 
          error: `API Error: ${responseText}` 
        };
      }
      
      if (responseText.includes('NO_ACTIVATION')) {
        console.log('❌ Activation not found');
        return { 
          success: false, 
          error: 'Activation ID not found' 
        };
      }

      console.log('⚠️ Unknown FirexOTP response, assuming cancelled:', responseText);
      return { success: true };

    } catch (error) {
      console.error('❌ FirexOTP Cancel Exception:', error.response?.data || error.message);
      
      if (error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT') {
        console.log('⚠️ Network error, assuming cancellation succeeded');
        return { success: true };
      }
      
      return { 
        success: false, 
        error: error.response?.data?.message || error.message 
      };
    }
  }

  // 🔥 ALL NEW APIs CANCEL ORDER
  async newapiCancelOrder(orderId, provider) {
    try {
      console.log(`🔍 ${provider.name} Cancel Request:`, {
        url: provider.base_url,
        api_key: provider.api_key ? '***' + provider.api_key.slice(-4) : 'MISSING',
        action: 'setStatus',
        id: orderId,
        status: provider.cancel_status_code || 8
      });

      const response = await axios.get(provider.base_url, {
        params: {
          api_key: provider.api_key,
          action: 'setStatus',
          id: orderId,
          status: provider.cancel_status_code || 8
        },
        timeout: 30000
      });

      console.log(`📥 ${provider.name} Cancel Raw Response:`, response.data);

      const responseText = response.data.toString();
      
      if (responseText.includes('ACCESS_CANCEL') || 
          responseText.includes('ACCESS_READY') ||
          responseText.includes('STATUS_CANCEL')) {
        console.log(`✅ ${provider.name} Number Successfully Cancelled`);
        return { success: true };
      }
      
      if (responseText.includes('ERROR')) {
        console.log(`❌ ${provider.name} Cancel Error:`, responseText);
        return { 
          success: false, 
          error: `API Error: ${responseText}` 
        };
      }
      
      if (responseText.includes('NO_ACTIVATION')) {
        console.log('❌ Activation not found');
        return { 
          success: false, 
          error: 'Activation ID not found' 
        };
      }

      console.log(`⚠️ Unknown ${provider.name} response, assuming cancelled:`, responseText);
      return { success: true };

    } catch (error) {
      console.error(`❌ ${provider.name} Cancel Exception:`, error.response?.data || error.message);
      
      if (error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT') {
        console.log('⚠️ Network error, assuming cancellation succeeded');
        return { success: true };
      }
      
      return { 
        success: false, 
        error: error.response?.data?.message || error.message 
      };
    }
  }

  // 🔥 SET ORDER STATUS FOR OTP RECEIPT
  async setOrderStatus(orderId, providerId, statusCode) {
    try {
      console.log(`🔄 Setting order status:`, {
        orderId: orderId,
        providerId: providerId,
        statusCode: statusCode
      });

      const provider = this.getProvider(providerId);
      if (!provider) {
        return { success: false, error: `Provider ${providerId} not found` };
      }

      switch(providerId) {
        case "1": // FirexOTP
          return await this.firexSetOrderStatus(orderId, provider, statusCode);
        
        case "2": // NEWAPI
        case "3": // NEW2
        case "4": // NEW3
        case "5": // NEW4
        case "6": // NEW5
          return await this.newapiSetOrderStatus(orderId, provider, statusCode);
        
        default:
          console.log(`⚠️ Unknown provider ${providerId}, using FirexOTP`);
          return await this.firexSetOrderStatus(orderId, provider, statusCode);
      }
    } catch (error) {
      console.error(`❌ Set order status error for provider ${providerId}:`, error);
      return { success: false, error: error.message };
    }
  }

  // 🔥 FirexOTP Set Status
  async firexSetOrderStatus(orderId, provider, statusCode) {
    try {
      console.log(`🔍 FirexOTP Set Status Request:`, {
        url: provider.base_url,
        api_key: provider.api_key ? '***' + provider.api_key.slice(-4) : 'MISSING',
        action: 'setStatus',
        id: orderId,
        status: statusCode
      });

      const response = await axios.get(provider.base_url, {
        params: {
          api_key: provider.api_key,
          action: 'setStatus',
          id: orderId,
          status: statusCode
        },
        timeout: 30000
      });

      console.log(`📥 FirexOTP Set Status Response:`, response.data);

      const responseText = response.data.toString();
      
      if (responseText.includes('ACCESS_READY') || 
          responseText.includes('ACCESS_ACTIVATION') ||
          responseText.includes('STATUS_')) {
        console.log('✅ FirexOTP Status Successfully Set');
        return { success: true, response: responseText };
      }
      
      if (responseText.includes('ERROR')) {
        console.log('❌ FirexOTP Set Status Error:', responseText);
        return { 
          success: false, 
          error: `API Error: ${responseText}` 
        };
      }

      console.log('⚠️ Unknown FirexOTP set status response:', responseText);
      return { success: true, response: responseText };

    } catch (error) {
      console.error('❌ FirexOTP Set Status Exception:', error.response?.data || error.message);
      return { 
        success: false, 
        error: error.response?.data?.message || error.message 
      };
    }
  }

  // 🔥 ALL NEW APIs SET ORDER STATUS
  async newapiSetOrderStatus(orderId, provider, statusCode) {
    try {
      console.log(`🔍 ${provider.name} Set Status Request:`, {
        url: provider.base_url,
        api_key: provider.api_key ? '***' + provider.api_key.slice(-4) : 'MISSING',
        action: 'setStatus',
        id: orderId,
        status: statusCode
      });

      const response = await axios.get(provider.base_url, {
        params: {
          api_key: provider.api_key,
          action: 'setStatus',
          id: orderId,
          status: statusCode
        },
        timeout: 30000
      });

      console.log(`📥 ${provider.name} Set Status Response:`, response.data);

      const responseText = response.data.toString();
      
      if (responseText.includes('ACCESS_READY') || 
          responseText.includes('ACCESS_ACTIVATION') ||
          responseText.includes('STATUS_')) {
        console.log(`✅ ${provider.name} Status Successfully Set`);
        return { success: true, response: responseText };
      }
      
      if (responseText.includes('ERROR')) {
        console.log(`❌ ${provider.name} Set Status Error:`, responseText);
        return { 
          success: false, 
          error: `API Error: ${responseText}` 
        };
      }

      console.log(`⚠️ Unknown ${provider.name} set status response:`, responseText);
      return { success: true, response: responseText };

    } catch (error) {
      console.error(`❌ ${provider.name} Set Status Exception:`, error.response?.data || error.message);
      return { 
        success: false, 
        error: error.response?.data?.message || error.message 
      };
    }
  }

  getAvailableProviders() {
    return Object.keys(this.providers).map(id => ({
      id: id,
      name: this.providers[id].name,
      cancel_status_code: this.providers[id].cancel_status_code || 8
    }));
  }
}

module.exports = UniversalAPIService;