import { type Request, type Response } from 'express';
import { pool } from '../config/db.js';
import {
    getMovieData,
    isProfane,
    normalizeReleasePreference,
    releaseDateFor,
    selectReleaseDates,
} from '../utils/helpers.js';
import { syncMovieData, isMovieSyncRunning } from '../services/movieService.js';

/**
 * Get Movie info using internal ID or TMDB id.
 * If fetching by TMDB and not in DB, it triggers the fetch-and-save flow.
 * PUBLIC
 */
export const getMovieInfo = async (req: Request, res: Response) => {
    const idParam = req.query.id as string;
    const isTmdb = req.query.tmdb === 'true';

    if (!idParam) {
        return res.status(400).send("ID is required");
    }

    const id = parseInt(idParam);

    try {
        let movie: any;

        if (isTmdb) {
            // Your helper likely handles its own pool connection/logic.
            // Ensure getMovieData is updated to use the new Postgres pool!
            movie = await getMovieData(id);
        } else {
            // Standard internal lookup
            const query = `SELECT * FROM "Movies" WHERE "MovieId" = $1`;
            const { rows } = await pool.query(query, [id]);
            movie = rows[0];
        }

        if (!movie) {
            return res.status(404).send("Movie not found");
        }

        return res.status(200).json(movie);
    } catch (err) {
        console.error('Error fetching movie info:', err);
        return res.status(500).send("Internal Server Error");
    }
};

/**
 * Get all movies in the global library.
 * PUBLIC
 */
export const getMovies = async (req: Request, res: Response) => {
    try {
        // Querying the full Movies table
        // We use double quotes for the table name to match your DBeaver migration
        const query = 'SELECT * FROM "Movies"';
        const { rows } = await pool.query(query);

        // Standard Postgres return is an array of objects
        return res.status(200).json(rows);

    } catch (err) {
        console.error('Database query failed:', err);
        return res.status(500).send("Internal Server Error");
    }
};

/**
 * Global update for all movies in the DB.
 * Syncs Box Office and Release Dates from TMDB.
 * This is a TEST ENDPOINT
 */
export const localBoxOfficeUpdate = async (req: Request, res: Response) => {
    if (isMovieSyncRunning()) {
        return res.status(409).json({ message: "A movie sync is already running." });
    }
    // Run the service logic
    await syncMovieData();
    return res.status(200).json({ message: "Update manually triggered and completed." });
};

/**
 * Search TMDB for movies and filter based on league dates.
 * Performs a secondary fetch for full movie details (like budget).
 */
export const searchMovies = async (req: Request, res: Response) => {
    const query = req.query.q as string;
    const { LeagueId } = req.body;

    if (!query) {
        return res.status(400).json({ message: "Query parameter 'q' is required" });
    }

    // MB-022. The window and the release preference now come from the LEAGUE,
    // not from the request body.
    //
    // No client ever sent ReleasePreference, so this defaulted to 'in' while
    // the draft validated picks against the league's own PreferredReleaseDate.
    // Every seeded league is 'us', so search filtered on international dates
    // and the draft then refused films it had just offered - and hid films
    // that were in fact draftable.
    //
    // Reading it from the league also means the client cannot widen its own
    // search window, and cannot drift out of step with the draft rules.
    let startDate = req.body.StartDate;
    let endDate = req.body.EndDate;
    let preference = normalizeReleasePreference(req.body.ReleasePreference);

    if (LeagueId !== undefined && LeagueId !== null) {
        const leagueId = Number(LeagueId);
        if (!Number.isInteger(leagueId) || leagueId <= 0) {
            return res.status(400).json({ message: "LeagueId must be a positive integer." });
        }
        const leagueRes = await pool.query(
            'SELECT "StartDate", "EndDate", "PreferredReleaseDate" FROM "Leagues" WHERE "LeagueId" = $1',
            [leagueId]
        );
        if (leagueRes.rows.length === 0) {
            return res.status(404).json({ message: "League not found." });
        }
        const league = leagueRes.rows[0];
        startDate = league.StartDate ?? league.startdate;
        endDate = league.EndDate ?? league.enddate;
        preference = normalizeReleasePreference(league.PreferredReleaseDate ?? league.preferredreleasedate);
    }

    const headers = {
        'accept': 'application/json',
        'Authorization': `Bearer ${process.env.TMDB_API_KEY}`
    };

    try {
        const searchUrl = `https://api.themoviedb.org/3/search/movie?query=${encodeURIComponent(query)}&include_adult=false&language=en-US&page=1`;
        const searchRes = await fetch(searchUrl, { method: 'GET', headers });
        const searchData: any = await searchRes.json();
        const rawResults = searchData.results || [];

        // 1. Fetch Release Dates for all results to apply logic
        const detailedResults = await Promise.all(
            rawResults.map(async (movie: any) => {
                const releaseUrl = `https://api.themoviedb.org/3/movie/${movie.id}/release_dates`;
                const releaseRes = await fetch(releaseUrl, { method: 'GET', headers });
                const releaseData: any = await releaseRes.json();

                // MB-022: the same selector getMovieData and the nightly sync
                // use. This was a third, subtly different copy - its fallbacks
                // differed, so a film with sparse release data could be
                // filtered on one date and validated against another.
                const selectedDate = releaseDateFor(
                    preference,
                    selectReleaseDates(releaseData.results, movie.release_date)
                );

                return { ...movie, calculated_release_date: selectedDate };
            })
        );

        // 2. Filter based on the chosen preference
        const filteredList = detailedResults.filter((movie: any) => {
            if (!movie.calculated_release_date) return false;
            const releaseDate = new Date(movie.calculated_release_date);
            const afterStart = startDate ? releaseDate >= new Date(startDate) : true;
            const beforeEnd = endDate ? releaseDate <= new Date(endDate) : true;
            return afterStart && beforeEnd;
        });

        // 3. Final Hydration (Details + Ownership)
        const fullDetailResults = await Promise.all(
            filteredList.map(async (movie: any) => {
                const detailUrl = `https://api.themoviedb.org/3/movie/${movie.id}?language=en-US`;
                const detailRes = await fetch(detailUrl, { method: 'GET', headers });
                const details = await detailRes.json();

                let ownedBy = null;
                if (LeagueId) {
                    const ownerQuery = `
                        SELECT t."TeamName", u."DisplayName" as "Owner"
                        FROM "TeamMovies" tm
                        JOIN "Teams" t ON tm."TeamId" = t."TeamId"
                        JOIN "Users" u ON t."OwnerUserId" = u."UserId"
                        JOIN "Movies" m ON tm."MovieId" = m."MovieId"
                        WHERE tm."LeagueId" = $1 AND m."TMDBId" = $2
                        LIMIT 1
                    `;
                    const ownerRes = await pool.query(ownerQuery, [LeagueId, movie.id]);
                    if (ownerRes.rows.length > 0) {
                        ownedBy = ownerRes.rows[0];
                    }
                }

                return {
                    ...details,
                    release_date: movie.calculated_release_date, // Return the date used for filtering
                    OwnedBy: ownedBy 
                };
            })
        );

        return res.status(200).json(fullDetailResults);

    } catch (error) {
        console.error("Detailed Search Failed:", error);
        return res.status(500).send("Internal Server Error");
    }
};

export const testProfanity = async (req: Request, res: Response) => {
    const text = req.query.text as string;
    if (!text) {
        return res.status(400).send("Query parameter 'text' is required");
    }

    try {
        const result = isProfane(text);
        return res.status(200).json({ text, isProfane: result });
    } catch (err) {
        console.error('Profanity check failed:', err);
        return res.status(500).send("Internal Server Error");
    }
}