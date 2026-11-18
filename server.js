const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const rateLimit = require("express-rate-limit");
require("dotenv").config();

const logger = require("./utils/logger");
const mikrotikRoutes = require("./routes/mikrotik");
const logsRoutes = require("./routes/logs");
const authRoutes = require("./routes/auth");
const { authenticateToken } = require("./middleware/auth");
const databaseRoutes = require("./routes/database");
const voiceRoutes = require("./routes/voice");
const hermesVoiceRoutes = require("./routes/hermesVoice");
const errorHandler = require("./middleware/errorHandler");
const { validateConfig } = require("./utils/validation");
const { initializePaymentScheduler } = require("./scheduler/paymentScheduler");
const { initializeBillingReminderScheduler } = require("./scheduler/billingReminderScheduler");
const { initializeQueueSnapshotScheduler } = require("./scheduler/queueSnapshotScheduler");
const { initializeUpsellBroadcastScheduler } = require("./scheduler/upsellBroadcastScheduler");
const {
  initializeExpiredUserScheduler,
} = require("./scheduler/expiredUserScheduler");
const db = require("./config/database");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3001;

// Validate configuration on startup
validateConfig();

// Test database connection
db.testConnection().then((connected) => {
  if (connected) {
    logger.info("PostgreSQL database connected successfully");
  } else {
    logger.warn(
      "PostgreSQL database connection failed - some features may not work",
    );
  }
});

// Security middleware
app.use(helmet());
app.use(compression());

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: "Too many requests from this IP, please try again later.",
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(limiter);

// CORS configuration
const corsOptions = {
  origin: process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(",")
    : ["http://localhost:5173", "http://localhost:3000"],
  credentials: true,
  optionsSuccessStatus: 200,
};
app.use(cors(corsOptions));

// Body parsing middleware
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Request logging
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path} - ${req.ip}`);
  next();
});

// Health check endpoint
app.get("/health", (req, res) => {
  res.status(200).json({
    status: "OK",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || "development",
  });
});

// Public routes
app.use("/api/auth", authRoutes);

// Protected API routes
app.use("/api/mikrotik", authenticateToken, mikrotikRoutes);
app.use("/api/logs", authenticateToken, logsRoutes);
app.use("/db", authenticateToken, databaseRoutes);
app.use("/api/voice", voiceRoutes);
app.use("/api/hermes", hermesVoiceRoutes);
app.use("/cron", require("./routes/cronRoute"));

// 404 handler
app.use("*", (req, res) => {
  res.status(404).json({
    success: false,
    message: "Endpoint not found",
  });
});

// Error handling middleware
app.use(errorHandler);

// Graceful shutdown
process.on("SIGTERM", () => {
  logger.info("SIGTERM received, shutting down gracefully");
  process.exit(0);
});

process.on("SIGINT", () => {
  logger.info("SIGINT received, shutting down gracefully");
  process.exit(0);
});

app.listen(PORT, "127.0.0.1", () => {
  logger.info(`Interfast Media Backend Server running on port ${PORT}`);
  logger.info(`Environment: ${process.env.NODE_ENV || "development"}`);

  // Initialize schedulers
  initializePaymentScheduler();
  initializeExpiredUserScheduler();
  initializeBillingReminderScheduler();
  initializeQueueSnapshotScheduler();
  initializeUpsellBroadcastScheduler();
});

module.exports = app;
