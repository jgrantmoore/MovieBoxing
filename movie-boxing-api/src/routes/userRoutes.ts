import { Router } from 'express';
import { 
    getTopPerformingMovies,
    getUser,
    getUserStats,
    updateUser,
    deleteUser,
    savePushToken,
    deletePushToken
} from '../controllers/userController.js';
import { authenticateToken, requireAuth } from '../middleware/auth.js';

const router = Router();

// GET /api/user/top-performing-movies?id=123
router.get('/top-performing-movies', authenticateToken, getTopPerformingMovies);
// GET /api/user?id=123
router.get('/', authenticateToken, getUser);
// GET /api/user/stats?id=123
router.get('/stats', authenticateToken, getUserStats);
// PUT /api/user/update
router.put('/update', authenticateToken, requireAuth, updateUser);
// DELETE /api/user — close the caller's own account (MB-023). No id parameter
// on purpose: this only ever acts on the authenticated user.
router.delete('/', authenticateToken, requireAuth, deleteUser);
// MB-050: push token registration. Both are caller-scoped - no user id in the
// body - so one account can never register or unregister another's device.
// POST /api/user/push-token
router.post('/push-token', authenticateToken, requireAuth, savePushToken);
// DELETE /api/user/push-token
router.delete('/push-token', authenticateToken, requireAuth, deletePushToken);

export default router;