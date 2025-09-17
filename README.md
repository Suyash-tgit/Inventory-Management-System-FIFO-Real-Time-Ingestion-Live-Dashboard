# Inventory Management System - FIFO Backend

A robust inventory management system backend implementing *First-In-First-Out (FIFO) costing method* with real-time Kafka integration, built with Node.js, Express, PostgreSQL, and Apache Kafka.

## 🏗️ Architecture Overview


┌─────────────────┐    ┌──────────────┐    ┌─────────────────┐
│   Kafka Topic   │───▶│   Backend    │───▶│   PostgreSQL    │
│ inventory-events│    │   Consumer   │    │    Database     │
└─────────────────┘    └──────────────┘    └─────────────────┘
        ▲                       │
        │                       ▼
┌─────────────────┐    ┌──────────────┐
│   Kafka Event   │    │  REST APIs   │
│   Producer      │    │  (Express)   │
└─────────────────┘    └──────────────┘
                              │
                              ▼
                    ┌──────────────┐
                    │   Frontend   │
                    │   Dashboard  │
                    └──────────────┘


## 🚀 Features

### Core FIFO Logic
- *Purchase Processing*: Creates inventory batches with timestamp-based ordering
- *Sale Processing*: Consumes oldest inventory batches first (FIFO)
- *Cost Calculation*: Accurate cost tracking using weighted average from consumed batches
- *Batch Tracking*: Detailed record of which batches were used for each sale

### Kafka Integration
- *Real-time Events*: Processes purchase and sale events via Kafka
- *Event Producer*: Send events programmatically or via CLI
- *Consumer Service*: Automatic processing of inventory events
- *Event Simulation*: Built-in tools for generating test data

### REST API Features
- *Authentication*: JWT-based user authentication with role-based access
- *Inventory Management*: Complete CRUD operations for products and inventory
- *Reporting*: Transaction history, aging reports, profit analysis
- *Real-time Dashboard Data*: Live inventory levels and transaction feeds

### Database Design
- *Normalized Schema*: Optimized for FIFO operations and reporting
- *Transaction Safety*: ACID compliance with proper transaction handling
- *Performance*: Indexed queries for fast inventory lookups
- *Audit Trail*: Complete history of all inventory movements

## 📁 Project Structure


src/
├── config/
│   ├── database.js          # PostgreSQL connection and query utilities
│   └── kafka.js             # Kafka configuration and connection setup
├── database/
│   └── migrate.js           # Database schema creation and sample data
├── kafka/
│   ├── consumer.js          # Kafka message consumer for inventory events
│   └── producer.js          # Kafka message producer and CLI tools
├── middleware/
│   ├── auth.js              # JWT authentication and authorization
│   └── validation.js        # Request validation schemas and middleware
├── routes/
│   ├── auth.js              # Authentication endpoints
│   ├── inventory.js         # Inventory management endpoints
│   └── products.js          # Product management endpoints
├── services/
│   └── fifoService.js       # Core FIFO business logic
├── utils/
│   └── logger.js            # Winston logger configuration
└── server.js                # Main application entry point


## 🛠️ Tech Stack

- *Runtime*: Node.js 18+
- *Framework*: Express.js
- *Database*: PostgreSQL 14+
- *Message Queue*: Apache Kafka / Redpanda
- *Authentication*: JSON Web Tokens (JWT)
- *Validation*: Joi
- *Logging*: Winston
- *Process Manager*: PM2 (production)

## 🔧 Installation & Setup

### Prerequisites

1. *Node.js 18+*
2. *PostgreSQL 14+*
3. *Apache Kafka* (or managed service like Confluent Cloud/Redpanda)

### 1. Clone and Install

bash
git clone <repository-url>
cd inventory-management-backend
npm install


### 2. Environment Configuration

Create a .env file in the root directory:

bash
# Server Configuration
PORT=3000
NODE_ENV=development

# Database Configuration
DATABASE_URL=postgresql://username:password@localhost:5432/inventory_management
DB_HOST=localhost
DB_PORT=5432
DB_NAME=inventory_management
DB_USER=your_db_user
DB_PASSWORD=your_db_password

# Kafka Configuration
KAFKA_BROKERS=localhost:9092
KAFKA_CLIENT_ID=inventory-management-backend
KAFKA_GROUP_ID=inventory-consumer-group
KAFKA_TOPIC=inventory-events

# JWT Configuration
JWT_SECRET=your-super-secret-jwt-key-change-this-in-production
JWT_EXPIRES_IN=24h

# Default Admin User
DEFAULT_ADMIN_USERNAME=admin
DEFAULT_ADMIN_PASSWORD=admin123


### 3. Database Setup

bash
# Create database
createdb inventory_management

# Run migrations (creates tables and sample data)
npm run db:migrate


### 4. Kafka Setup

#### Option A: Local Kafka
bash
# Download and start Kafka
# Follow Apache Kafka quickstart guide
# Create topic
kafka-topics.sh --create --topic inventory-events --bootstrap-server localhost:9092


#### Option B: Redpanda (Kafka-compatible)
bash
# Using Docker
docker run -d --name redpanda \
  -p 9092:9092 \
  -p 9644:9644 \
  redpandadata/redpanda:latest \
  redpanda start \
  --smp 1 \
  --reserve-memory 0M \
  --overprovisioned \
  --node-id 0 \
  --kafka-addr PLAINTEXT://0.0.0.0:29092,OUTSIDE://0.0.0.0:9092 \
  --advertise-kafka-addr PLAINTEXT://redpanda:29092,OUTSIDE://localhost:9092


### 5. Start the Application

bash
# Development mode with auto-reload
npm run dev

# Production mode
npm start


## 🔥 FIFO Logic Explained

The system implements *First-In-First-Out* inventory costing, which means:

### Purchase Events
json
{
  "product_id": "PRD001",
  "event_type": "purchase",
  "quantity": 100,
  "unit_price": 10.50,
  "timestamp": "2025-01-15T10:00:00Z"
}

- Creates a new *inventory batch* with timestamp
- Each batch tracks: quantity purchased, remaining quantity, unit price

### Sale Events
json
{
  "product_id": "PRD001",
  "event_type": "sale",
  "quantity": 50,
  "timestamp": "2025-01-15T15:00:00Z"
}

- Consumes inventory from *oldest batches first*
- Calculates exact cost based on consumed batch prices
- Records detailed batch consumption for audit trail

### Example FIFO Calculation


Inventory Batches (oldest first):
Batch 1: 100 units @ $10.00 (purchased Jan 1)
Batch 2: 100 units @ $12.00 (purchased Jan 5)

Sale: 150 units
Result:
- 100 units from Batch 1 @ $10.00 = $1,000
- 50 units from Batch 2 @ $12.00 = $600
- Total cost: $1,600
- Average unit cost: $10.67


## 🎮 Usage Examples

### 1. Start the Server
bash
npm run dev


### 2. Login to Get Token
bash
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username": "admin", "password": "admin123"}'


### 3. Send Purchase Event
bash
npm run kafka:producer purchase PRD001 100 25.50


### 4. Send Sale Event
bash
npm run kafka:producer sale PRD001 30


### 5. Generate Sample Data
bash
npm run kafka:producer demo


### 6. Check Inventory
bash
curl -H "Authorization: Bearer <your-token>" \
  http://localhost:3000/api/inventory/summary


## 📊 API Endpoints

### Authentication
- POST /api/auth/login - User login
- GET /api/auth/me - Get current user info
- POST /api/auth/register - Create user (admin only)

### Products
- GET /api/products - List all products
- POST /api/products - Create product (admin only)
- GET /api/products/:id - Get product details
- PUT /api/products/:id - Update product (admin only)
- DELETE /api/products/:id - Delete product (admin only)

### Inventory
- GET /api/inventory/summary - Inventory overview
- GET /api/inventory/product/:id - Product inventory details
- GET /api/inventory/transactions - Transaction history
- GET /api/inventory/aging - Inventory aging report
- POST /api/inventory/events - Send manual Kafka event
- POST /api/inventory/simulate - Generate test data (admin only)

### Health & Documentation
- GET /health - Service health check
- GET /api/docs - API documentation
- GET / - API overview

## 🧪 Testing & Simulation

### Generate Sample Events
bash
# Generate comprehensive test data
npm run kafka:producer demo

# Send specific purchase
npm run kafka:producer purchase PRD001 100 15.75

# Send specific sale
npm run kafka:producer sale PRD001 25


### Monitor Logs
bash
# Watch all logs
tail -f logs/combined.log

# Watch error logs only
tail -f logs/error.log


## 🚀 Deployment

### Environment Variables for Production
bash
NODE_ENV=production
PORT=3000
DATABASE_URL=postgresql://user:pass@host:port/dbname
KAFKA_BROKERS=broker1:9092,broker2:9092,broker3:9092
JWT_SECRET=your-super-secure-secret-key


### Using PM2
bash
# Install PM2
npm install -g pm2

# Start application
pm2 start src/server.js --name "inventory-backend"

# Monitor
pm2 monit

# Logs
pm2 logs inventory-backend


### Docker Deployment
dockerfile
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY src/ ./src/
EXPOSE 3000
CMD ["npm", "start"]


## 🔍 Monitoring & Logging

### Health Check
bash
curl http://localhost:3000/health


### Log Levels
- *Error*: Application errors, failed operations
- *Warn*: Invalid requests, authentication failures
- *Info*: Request/response logging, business operations
- *Debug*: Detailed execution flow (development only)

## 🔐 Security Features

- *JWT Authentication*: Secure token-based authentication
- *Role-based Access*: Admin and user roles with different permissions
- *Rate Limiting*: Protection against abuse
- *Input Validation*: Comprehensive request validation
- *Security Headers*: Helmet.js for security headers
- *Password Hashing*: Bcrypt with salt rounds

## 🐛 Troubleshooting

### Common Issues

1. *Database Connection Failed*
   bash
   # Check PostgreSQL is running
   pg_isready -h localhost -p 5432
   
   # Test connection
   psql -h localhost -U your_user -d inventory_management
   

2. *Kafka Connection Failed*
   bash
   # Check Kafka is running
   kafka-topics.sh --list --bootstrap-server localhost:9092
   
   # Create topic if missing
   kafka-topics.sh --create --topic inventory-events --bootstrap-server localhost:9092
   

3. *Migration Errors*
   bash
   # Drop and recreate database
   dropdb inventory_management && createdb inventory_management
   npm run db:migrate
   

### Debug Mode
bash
NODE_ENV=development DEBUG=* npm run dev


## 📈 Performance Considerations

- *Database Indexing*: Optimized indexes for FIFO queries
- *Connection Pooling*: PostgreSQL connection pool management
- *Batch Processing*: Efficient bulk operations
- *Memory Management*: Proper resource cleanup
- *Caching*: Consider Redis for frequently accessed data

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Commit changes
4. Push to the branch
5. Create a Pull Request

## 📝 License

MIT License - see LICENSE file for details.

## 🔗 Links

- *Frontend Repository*: [Link to frontend repo]
- *Live Demo*: [Your deployed URL]
- *API Documentation*: [Your API docs URL]

---

*Default Login Credentials:*
- Username: admin
- Password: admin123

Remember to change default credentials in production!
