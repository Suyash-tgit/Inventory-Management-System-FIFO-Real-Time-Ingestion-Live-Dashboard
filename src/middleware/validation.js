const Joi = require('joi');
const logger = require('../utils/logger');

// Validation middleware factory
const validate = (schema) => {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, {
      abortEarly: false,
      allowUnknown: false,
      stripUnknown: true
    });

    if (error) {
      const errorMessages = error.details.map(detail => ({
        field: detail.path.join('.'),
        message: detail.message
      }));

      logger.warn('Validation error:', errorMessages);
      
      return res.status(400).json({
        success: false,
        message: 'Validation error',
        errors: errorMessages
      });
    }

    req.validatedData = value;
    next();
  };
};

// Schema definitions
const schemas = {
  // User login schema
  login: Joi.object({
    username: Joi.string().trim().min(3).max(50).required().messages({
      'string.empty': 'Username is required',
      'string.min': 'Username must be at least 3 characters long',
      'string.max': 'Username must not exceed 50 characters',
      'any.required': 'Username is required'
    }),
    password: Joi.string().min(6).max(255).required().messages({
      'string.empty': 'Password is required',
      'string.min': 'Password must be at least 6 characters long',
      'string.max': 'Password must not exceed 255 characters',
      'any.required': 'Password is required'
    })
  }),

  // User registration schema (for admin creating new users)
  register: Joi.object({
    username: Joi.string().trim().min(3).max(50).required().messages({
      'string.empty': 'Username is required',
      'string.min': 'Username must be at least 3 characters long',
      'string.max': 'Username must not exceed 50 characters',
      'any.required': 'Username is required'
    }),
    password: Joi.string().min(6).max(255).required().messages({
      'string.empty': 'Password is required',
      'string.min': 'Password must be at least 6 characters long',
      'string.max': 'Password must not exceed 255 characters',
      'any.required': 'Password is required'
    }),
    role: Joi.string().valid('user', 'admin').default('user').messages({
      'any.only': 'Role must be either "user" or "admin"'
    })
  }),

  // Product creation/update schema
  product: Joi.object({
    product_id: Joi.string().trim().min(1).max(50).required().messages({
      'string.empty': 'Product ID is required',
      'string.min': 'Product ID cannot be empty',
      'string.max': 'Product ID must not exceed 50 characters',
      'any.required': 'Product ID is required'
    }),
    name: Joi.string().trim().min(1).max(255).required().messages({
      'string.empty': 'Product name is required',
      'string.min': 'Product name cannot be empty',
      'string.max': 'Product name must not exceed 255 characters',
      'any.required': 'Product name is required'
    }),
    description: Joi.string().trim().max(1000).allow('').optional().messages({
      'string.max': 'Description must not exceed 1000 characters'
    })
  }),

  // Product update schema (for PUT requests)
  productUpdate: Joi.object({
    name: Joi.string().trim().min(1).max(255).required().messages({
      'string.empty': 'Product name is required',
      'string.min': 'Product name cannot be empty',
      'string.max': 'Product name must not exceed 255 characters',
      'any.required': 'Product name is required'
    }),
    description: Joi.string().trim().max(1000).allow('').optional().messages({
      'string.max': 'Description must not exceed 1000 characters'
    })
  }),

  // Kafka inventory event schema (for manual event creation)
  inventoryEvent: Joi.object({
    product_id: Joi.string().trim().min(1).max(50).required().messages({
      'string.empty': 'Product ID is required',
      'string.min': 'Product ID cannot be empty',
      'string.max': 'Product ID must not exceed 50 characters',
      'any.required': 'Product ID is required'
    }),
    event_type: Joi.string().valid('purchase', 'sale').required().messages({
      'any.only': 'Event type must be either "purchase" or "sale"',
      'any.required': 'Event type is required'
    }),
    quantity: Joi.number().integer().positive().required().messages({
      'number.base': 'Quantity must be a number',
      'number.integer': 'Quantity must be an integer',
      'number.positive': 'Quantity must be a positive number',
      'any.required': 'Quantity is required'
    }),
    unit_price: Joi.when('event_type', {
      is: 'purchase',
      then: Joi.number().positive().precision(2).required().messages({
        'number.base': 'Unit price must be a number',
        'number.positive': 'Unit price must be a positive number',
        'number.precision': 'Unit price must have at most 2 decimal places',
        'any.required': 'Unit price is required for purchase events'
      }),
      otherwise: Joi.forbidden().messages({
        'any.unknown': 'Unit price is not allowed for sale events'
      })
    }),
    timestamp: Joi.date().iso().optional().default(() => new Date()).messages({
      'date.format': 'Timestamp must be in ISO format (YYYY-MM-DDTHH:mm:ss.sssZ)'
    })
  }),

  // Batch events schema (for sending multiple events at once)
  batchEvents: Joi.object({
    events: Joi.array().items(
      Joi.object({
        product_id: Joi.string().trim().min(1).max(50).required(),
        event_type: Joi.string().valid('purchase', 'sale').required(),
        quantity: Joi.number().integer().positive().required(),
        unit_price: Joi.when('event_type', {
          is: 'purchase',
          then: Joi.number().positive().precision(2).required(),
          otherwise: Joi.forbidden()
        }),
        timestamp: Joi.date().iso().optional().default(() => new Date())
      })
    ).min(1).max(50).required().messages({
      'array.min': 'At least one event is required',
      'array.max': 'Maximum 50 events allowed per batch',
      'any.required': 'Events array is required'
    })
  }),

  // Password change schema
  changePassword: Joi.object({
    currentPassword: Joi.string().required().messages({
      'string.empty': 'Current password is required',
      'any.required': 'Current password is required'
    }),
    newPassword: Joi.string().min(6).max(255).required().messages({
      'string.empty': 'New password is required',
      'string.min': 'New password must be at least 6 characters long',
      'string.max': 'New password must not exceed 255 characters',
      'any.required': 'New password is required'
    })
  }),

  // Query parameters validation schemas
  queryParams: {
    // Pagination parameters
    pagination: Joi.object({
      page: Joi.number().integer().min(1).default(1).messages({
        'number.base': 'Page must be a number',
        'number.integer': 'Page must be an integer',
        'number.min': 'Page must be at least 1'
      }),
      limit: Joi.number().integer().min(1).max(100).default(20).messages({
        'number.base': 'Limit must be a number',
        'number.integer': 'Limit must be an integer',
        'number.min': 'Limit must be at least 1',
        'number.max': 'Limit must not exceed 100'
      })
    }),
    
    // Date range parameters
    dateRange: Joi.object({
      start_date: Joi.date().iso().optional().messages({
        'date.format': 'Start date must be in ISO format (YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss.sssZ)'
      }),
      end_date: Joi.date().iso().min(Joi.ref('start_date')).optional().messages({
        'date.format': 'End date must be in ISO format (YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss.sssZ)',
        'date.min': 'End date must be after start date'
      }),
      product_id: Joi.string().trim().optional().messages({
        'string.base': 'Product ID must be a string'
      })
    }),

    // Search parameters
    search: Joi.object({
      search: Joi.string().trim().max(100).optional().messages({
        'string.max': 'Search query must not exceed 100 characters'
      }),
      page: Joi.number().integer().min(1).default(1),
      limit: Joi.number().integer().min(1).max(100).default(20)
    }),

    // Inventory filters
    inventoryFilter: Joi.object({
      product_id: Joi.string().trim().optional(),
      include_empty: Joi.boolean().default(false).messages({
        'boolean.base': 'include_empty must be a boolean value'
      }),
      min_quantity: Joi.number().integer().min(0).optional().messages({
        'number.base': 'min_quantity must be a number',
        'number.integer': 'min_quantity must be an integer',
        'number.min': 'min_quantity must be at least 0'
      }),
      max_quantity: Joi.number().integer().min(Joi.ref('min_quantity')).optional().messages({
        'number.base': 'max_quantity must be a number',
        'number.integer': 'max_quantity must be an integer',
        'number.min': 'max_quantity must be greater than or equal to min_quantity'
      })
    })
  },

  // Simulation parameters
  simulation: Joi.object({
    count: Joi.number().integer().min(1).max(100).default(10).messages({
      'number.base': 'Count must be a number',
      'number.integer': 'Count must be an integer',
      'number.min': 'Count must be at least 1',
      'number.max': 'Count must not exceed 100'
    }),
    product_ids: Joi.array().items(
      Joi.string().trim().min(1).max(50)
    ).min(1).default(['PRD001', 'PRD002', 'PRD003']).messages({
      'array.min': 'At least one product ID is required',
      'string.min': 'Product ID cannot be empty',
      'string.max': 'Product ID must not exceed 50 characters'
    })
  })
};

// Middleware for query parameter validation
const validateQuery = (schema) => {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.query, {
      abortEarly: false,
      allowUnknown: true,  // Allow unknown query parameters
      stripUnknown: true   // Remove unknown parameters
    });

    if (error) {
      const errorMessages = error.details.map(detail => ({
        field: detail.path.join('.'),
        message: detail.message
      }));

      logger.warn('Query parameter validation error:', errorMessages);

      return res.status(400).json({
        success: false,
        message: 'Query parameter validation error',
        errors: errorMessages
      });
    }

    req.validatedQuery = value;
    next();
  };
};

// Middleware for path parameter validation
const validateParams = (schema) => {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.params, {
      abortEarly: false,
      allowUnknown: false,
      stripUnknown: true
    });

    if (error) {
      const errorMessages = error.details.map(detail => ({
        field: detail.path.join('.'),
        message: detail.message
      }));

      logger.warn('Path parameter validation error:', errorMessages);

      return res.status(400).json({
        success: false,
        message: 'Path parameter validation error',
        errors: errorMessages
      });
    }

    req.validatedParams = value;
    next();
  };
};

// Common parameter schemas
const paramSchemas = {
  productId: Joi.object({
    productId: Joi.string().trim().min(1).max(50).required().messages({
      'string.empty': 'Product ID is required',
      'string.min': 'Product ID cannot be empty',
      'string.max': 'Product ID must not exceed 50 characters',
      'any.required': 'Product ID is required'
    })
  }),
  
  userId: Joi.object({
    userId: Joi.number().integer().positive().required().messages({
      'number.base': 'User ID must be a number',
      'number.integer': 'User ID must be an integer',
      'number.positive': 'User ID must be a positive number',
      'any.required': 'User ID is required'
    })
  }),

  saleId: Joi.object({
    saleId: Joi.number().integer().positive().required().messages({
      'number.base': 'Sale ID must be a number',
      'number.integer': 'Sale ID must be an integer',
      'number.positive': 'Sale ID must be a positive number',
      'any.required': 'Sale ID is required'
    })
  })
};

// Helper function to validate individual fields
const validateField = (value, schema) => {
  const { error, value: validatedValue } = schema.validate(value);
  if (error) {
    throw new Error(error.details[0].message);
  }
  return validatedValue;
};

// Custom validation functions for specific use cases
const customValidations = {
  // Validate product ID format
  isValidProductId: (productId) => {
    const schema = Joi.string().pattern(/^[A-Z]{3}[0-9]{3}$/).required();
    const { error } = schema.validate(productId);
    return !error;
  },

  // Validate price format
  isValidPrice: (price) => {
    const schema = Joi.number().positive().precision(2).required();
    const { error } = schema.validate(price);
    return !error;
  },

  // Validate quantity format
  isValidQuantity: (quantity) => {
    const schema = Joi.number().integer().positive().required();
    const { error } = schema.validate(quantity);
    return !error;
  },

  // Validate timestamp format
  isValidTimestamp: (timestamp) => {
    const schema = Joi.date().iso().required();
    const { error } = schema.validate(timestamp);
    return !error;
  }
};

// Error handler for validation errors
const handleValidationError = (error, req, res, next) => {
  if (error && error.isJoi) {
    const errorMessages = error.details.map(detail => ({
      field: detail.path.join('.'),
      message: detail.message
    }));

    logger.warn('Validation error caught by error handler:', errorMessages);

    return res.status(400).json({
      success: false,
      message: 'Validation error',
      errors: errorMessages
    });
  }
  next(error);
};

module.exports = {
  validate,
  validateQuery,
  validateParams,
  schemas,
  paramSchemas,
  validateField,
  customValidations,
  handleValidationError
}