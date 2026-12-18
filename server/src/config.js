export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/campusbid',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-me',
  clientOrigin: process.env.CLIENT_ORIGIN || '*',
  antiSnipeWindowMs: Number(process.env.ANTI_SNIPE_WINDOW_MS ?? 30_000), // a bid inside this window extends the auction
  antiSnipeExtendMs: Number(process.env.ANTI_SNIPE_EXTEND_MS ?? 30_000),
  minIncrement: 1,
  appUrl: process.env.APP_URL || 'http://localhost:5173',
  adminEmails: (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean),
  smtpUrl: process.env.SMTP_URL, // e.g. smtps://user:app-password@smtp.gmail.com
  mailFrom: process.env.MAIL_FROM || 'CampusBid <no-reply@campusbid.local>',
  payWindowHours: Number(process.env.PAY_WINDOW_HOURS || 48),
  allowShortAuctions: process.env.ALLOW_SHORT_AUCTIONS === '1', // test only
  razorpay: { keyId: process.env.RAZORPAY_KEY_ID, keySecret: process.env.RAZORPAY_KEY_SECRET, webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET },
  cloudinary: {
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  },
};
