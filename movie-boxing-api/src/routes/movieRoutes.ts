import { Router } from 'express';
import { 
    getMovieInfo ,
    getMovies,
    localBoxOfficeUpdate,
    searchMovies,
    testProfanity
} from '../controllers/movieController.js';
import { authenticateToken, requireAuth, requireAdmin } from '../middleware/auth.js';

const router = Router();

// Hits /api/movies/info?id=123&tmdb=true
router.get('/info', getMovieInfo);
// Hits /api/movies
router.get('/', getMovies);
// Hits /api/movies/local-box-office-update
router.get('/local-box-office-update', authenticateToken, requireAuth, requireAdmin, localBoxOfficeUpdate);
// Post hits /api/movies/search with body { "StartDate": "2020-01-01", "EndDate": "2021-01-01" } and query ?q=Inception
router.post('/search', searchMovies);

// Hits /api/movies/test-profane?text=... (admin only)
router.get('/test-profane', authenticateToken, requireAuth, requireAdmin, testProfanity);

export default router;