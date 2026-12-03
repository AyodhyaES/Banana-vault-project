
// ============================================================
// BANANA MYSTERY VAULT - DATABASE CONNECTION AND USER MODEL
// ============================================================

const mongoose = require('mongoose');

// ============================================================
// MONGODB CONNECTION
// ============================================================

const uri =
    process.env.MONGODB_URI ||
    'mongodb://127.0.0.1:27017/banana_vault';

mongoose.connect(uri)
    .then(() => {
        console.log('[DATABASE] MongoDB connected successfully.');
    })
    .catch((error) => {
        console.error('[DATABASE ERROR]', error.message);
    });

// ============================================================
// USER SCHEMA
// ============================================================

const userSchema = new mongoose.Schema({

    // --------------------------------------------------------
    // ACCOUNT INFORMATION
    // --------------------------------------------------------

    username: {
        type: String,
        required: true,
        trim: true
    },

    usernameKey: {
        type: String,
        required: true,
        lowercase: true,
        trim: true
    },

    email: {
        type: String,
        required: true,
        trim: true,
        lowercase: true
    },

    emailKey: {
        type: String,
        required: true,
        lowercase: true,
        trim: true
    },

    passwordHash: {
        type: String,
        required: true
    },

    // Keep uniqueness in the index declaration below only.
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

    // --------------------------------------------------------
    // EMAIL VERIFICATION
    // --------------------------------------------------------

    emailVerified: {
        type: Boolean,
        default: false
    },

    emailCodeHash: {
        type: String,
        default: ''
    },

    emailCodeExpires: {
        type: Date,
        default: null
    },

    emailCodeTries: {
        type: Number,
        default: 0
    },

    emailCodeSentAt: {
        type: Date,
        default: null
    },

    verificationCreatedAt: {
        type: Date,
        default: null
    },

    // --------------------------------------------------------
    // LOGIN EMAIL OTP
    // --------------------------------------------------------

    emailOtpHash: {
        type: String,
        default: ''
    },

    emailOtpExpires: {
        type: Date,
        default: null
    },

    emailOtpTries: {
        type: Number,
        default: 0
    },

    emailOtpSentAt: {
        type: Date,
        default: null
    },

    // --------------------------------------------------------
    // AUTHENTICATOR APP TWO-FACTOR AUTHENTICATION
    // --------------------------------------------------------

    twoFactorSecret: {
        type: String,
        default: ''
    },

    twoFactorEnabled: {
        type: Boolean,
        default: false
    },

    twoFactorLastStep: {
        type: Number,
        default: 0
    },

    // --------------------------------------------------------
    // GAME PROGRESS
    // --------------------------------------------------------

    coins: {
        type: Number,
        default: 20,
        min: 0
    },

    lives: {
        type: Number,
        default: 3,
        min: 0
    },

    score: {
        type: Number,
        default: 0,
        min: 0
    },

    hints: {
        type: Number,
        default: 1,
        min: 0
    },

    keys: {
        type: [String],
        default: []
    },

    unlocked: {
        type: Number,
        default: 1,
        min: 1
    },

    done: {
        type: [String],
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
// Each index is declared only once.
// ============================================================

// Unique username
userSchema.index(
    { usernameKey: 1 },
    {
        unique: true,
        partialFilterExpression: {
            usernameKey: { $type: 'string' }
        }
    }
);

// Unique email
userSchema.index(
    { emailKey: 1 },
    {
        unique: true,
        partialFilterExpression: {
            emailKey: { $type: 'string' }
        }
    }
);

// Unique Explorer ID - declared ONLY here.
// Do not add unique: true or index: true to the field above.
userSchema.index(
    { explorerId: 1 },
    { unique: true }
);

// Automatically remove unverified accounts after 24 hours.
userSchema.index(
    { verificationCreatedAt: 1 },
    {
        expireAfterSeconds: 86400,
        partialFilterExpression: {
            emailVerified: false
        }
    }
);

// ============================================================
// USER MODEL
// ============================================================

const User =
    mongoose.models.User ||
    mongoose.model('User', userSchema);

// ============================================================
// EXPORTS
// ============================================================

module.exports = {
    mongoose,
    User
};
