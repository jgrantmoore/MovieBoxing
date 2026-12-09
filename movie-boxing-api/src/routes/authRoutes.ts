import { Router } from 'express';
import { login, register, syncGoogleUser, checkUsername, logout, refresh, verifyEmail, resendCode } from '../controllers/authController.js';


const router = Router();

// Health check route (The "Arena is Ready" replacement)
router.get('/login', (req, res) => res.status(200).send("Arena is Ready."));

// POST /api/auth/login
router.post('/login', login);
// POST /api/auth/register
router.post('/register', register);
// POST /api/auth/sync-google
router.post('/sync-google', syncGoogleUser);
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

export default router;