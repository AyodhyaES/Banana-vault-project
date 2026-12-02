
// ============================================================
// BANANA MYSTERY VAULT - MongoDB CONNECTION AND PLAYER MODEL
// ============================================================

const mongoose = require('mongoose');

// MongoDB connection
const uri =
  process.env.MONGODB_URI ||
  'mongodb://127.0.0.1:27017/banana_vault';

mongoose.connect(uri)
  .then(() => console.log('[DATABASE] MongoDB connected successfully.'))
  .catch(error =>
    console.error('[DATABASE] MongoDB connection failed:', error.message)
  );

// Player schema
const userSchema = new mongoose.Schema({

  // Account information
  username: {
    type: String,
    required: true,
    trim: true,
    minlength: 3,
    maxlength: 16
  },

  usernameKey: {
    type: String,
    required: true
  },

  passwordHash: {
    type: String,
    required: true
  },

  explorerId: {
    type: String,
    required: true
  },

  avatar: {
    type: Number,
    default: 0,
    min: 0,
    max: 5
  },

  // Two-factor login (authenticator app, TOTP)
  twoFactorSecret: { type: String, default: '' },
  twoFactorEnabled: { type: Boolean, default: false },
  twoFactorLastStep: { type: Number, default: 0 },   // stops a code being used twice

  // Email verification
  emailVerified: {
    type: Boolean,
    default: false
  },

  emailCodeHash: {
    type: String,
    default: ''
  },

  emailCodeExpires: {
    type: Number,
    default: 0
  },

  emailCodeTries: {
    type: Number,
    default: 0
  },

  emailCodeSentAt: {
    type: Number,
    default: 0
  },

  // Login two-factor authentication
  emailOtpHash: {
    type: String,
    default: ''
  },

  emailOtpExpires: {
    type: Number,
    default: 0
  },

  emailOtpTries: {
    type: Number,
    default: 0
  },

  emailOtpSentAt: {
    type: Number,
    default: 0
  },

  // Player progress
  coins: {
    type: Number,
    default: 20
  },

  lives: {
    type: Number,
    default: 3
  },

  score: {
    type: Number,
    default: 0
  },

  hints: {
    type: Number,
    default: 1
  },

  keys: {
    type: [String],
    default: []
  },

  unlocked: {
    type: Number,
    default: 1
  },

  done: {
    type: [Number],
    default: []
  },

  best: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  }

}, {
  timestamps: true
});

// ============================================================
// DATABASE INDEXES
// ============================================================

// Unique usernames, ignoring uppercase/lowercase differences
userSchema.index(
  { usernameKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      usernameKey: { $type: 'string' }
    }
  }
);

// Unique email addresses, ignoring uppercase/lowercase differences
userSchema.index(
  { emailKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      emailKey: { $type: 'string' }
    }
  }
);

// Unique Explorer IDs
userSchema.index(
  { explorerId: 1 },
  { unique: true }
);

// Automatically remove unverified registrations after 24 hours.
// verificationCreatedAt is set when a new account is registered.
userSchema.add({
  verificationCreatedAt: {
    type: Date,
    default: null
  }
});

userSchema.index(
  { verificationCreatedAt: 1 },
  {
    expireAfterSeconds: 24 * 60 * 60,
    partialFilterExpression: {
      emailVerified: false,
      verificationCreatedAt: { $type: 'date' }
    }
  }
);

// ============================================================
// PLAYER MODEL
// ============================================================

const User = mongoose.model('User', userSchema);

module.exports = {
  mongoose,
  User
};
