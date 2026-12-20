import { Router } from 'express';
import { login, register, syncGoogleUser, syncAppleUser, checkUsername, logout, refresh, verifyEmail, resendCode, forgotPassword, resetPassword } from '../controllers/authController.js';


const router = Router();

// Health check route (The "Arena is Ready" replacement)
router.get('/login', (req, res) => res.status(200).send("Arena is Ready."));

// POST /api/auth/login
router.post('/login', login);
// POST /api/auth/register
router.post('/register', register);
// POST /api/auth/sync-google
router.post('/sync-google', syncGoogleUser);
// POST /api/auth/apple — MB-061, Sign in with Apple
router.post('/apple', syncAppleUser);
// POST /api/auth/check-username
router.post('/check-username', checkUsername);
// POST /api/auth/logout
router.post('/logout', logout);
// POST /api/auth/refresh
router.post('/refresh', refresh);
// POST /api/auth/verify-email
router.post('/verify-email', verifyEmail);
// POST /api/auth/resend-code
router.post('/resend-code', resendCode);
// MB-059. Password reset. forgot-password issues a single-use code by email,
// reset-password redeems it. Neither takes a token: the whole point is that
// the caller cannot log in.
// POST /api/auth/forgot-password
router.post('/forgot-password', forgotPassword);
// POST /api/auth/reset-password
router.post('/reset-password', resetPassword);

export default router;