import { pool } from '../config/db.js';
import { selectReleaseDates, toCalendarDateString } from '../utils/helpers.js';

// Single-flight guard: the sync takes minutes, so never run two at once.
let syncInProgress = false;

export function isMovieSyncRunning() {
    return syncInProgress;
}

export async function syncMovieData() {
    if (syncInProgress) {
        console.log('Cron Job: Movie Sync already running, skipping.');
        return;
    }
    syncInProgress = true;
    console.log('Cron Job: Starting Daily Movie Sync...');

    try {
        const { rows: movies } = await pool.query('SELECT * FROM "Movies"');

        for (const movie of movies) {
            try {
                const options = {
                    method: 'GET',
                    headers: {
                        accept: 'application/json',
                        Authorization: `Bearer ${process.env.TMDB_API_KEY}`
                    }
                };

                const response = await fetch(
                    `https://api.themoviedb.org/3/movie/${movie.TMDBId || movie.tmdbid}?append_to_response=release_dates`,
                    options
                );

                if (!response.ok) {
                    console.error(`TMDB API Error for TMDB ID ${movie.TMDBId}: ${movie.Title}:`, await response.text());
                } else {

                    const movieData: any = await response.json();

                    // TMDB nests the append_to_response inside the movie object
                    const releaseResults = movieData.release_dates?.results || [];

                    // MB-022: one shared selector. This used to fall back
                    // differently from getMovieData and from search, so the
                    // nightly sync could quietly move a film's date onto a
                    // different answer than the one it was drafted under.
                    const picked = selectReleaseDates(releaseResults, movieData.release_date);
                    const internationalReleaseDateStr: string =
                        picked.internationalReleaseDate || new Date().toISOString();
                    const usReleaseDateStr: string =
                        picked.usReleaseDate || internationalReleaseDateStr;

                    // --- 3. CHANGE DETECTION ---
                    const dbUSDateRaw = movie.USReleaseDate || new Date(0).toISOString();
                    const dbINTLDateRaw = movie.InternationalReleaseDate || new Date(0).toISOString();
                    // MB-022: compare calendar days through the same helper the
                    // write uses, so "changed" cannot mean "the timezone moved
                    // it". These four lines used to do their own conversion and
                    // were a day out for any positive UTC offset.
                    const dbUSDate = toCalendarDateString(dbUSDateRaw);
                    const dbINTLDate = toCalendarDateString(dbINTLDateRaw);
                    const tmdbUSDate = toCalendarDateString(usReleaseDateStr);
                    const tmdbINTLDate = toCalendarDateString(internationalReleaseDateStr);

                    const hasBoxOfficeChanged = Number(movieData.revenue) !== Number(movie.BoxOffice || movie.boxoffice);
                    const hasUSReleaseDateChanged = tmdbUSDate !== dbUSDate;
                    const hasINTLReleaseDateChanged = tmdbINTLDate !== dbINTLDate;

                    const newPosterUrl = movieData.poster_path ? movieData.poster_path : movie.PosterUrl;
                    const hasPosterChanged = newPosterUrl !== (movie.PosterUrl);

                    const newTitle = movieData.title ? movieData.title : movie.Title;
                    const hasTitleChanged = newTitle !== (movie.Title);

                    if (hasBoxOfficeChanged || hasUSReleaseDateChanged || hasINTLReleaseDateChanged || hasPosterChanged || hasTitleChanged) {
                        // Fixed the trailing comma/duplicate column in the SQL query
                        const query = `
                            UPDATE "Movies"
                            SET "BoxOffice" = $1, 
                                "USReleaseDate" = $2,
                                "InternationalReleaseDate" = $3,
                                "PosterUrl" = $4,
                                "Title" = $5
                            WHERE "TMDBId" = $6
                        `;

                        const newRevenue = (movieData.revenue == null) ? 0 : movieData.revenue;

                        await pool.query(query, [
                            newRevenue,
                            // MB-022: the old comment here claimed "DB driver
                            // handles Date objects". It does, but for a `date`
                            // column it takes the LOCAL calendar day, so this
                            // wrote every date a day early whenever the process
                            // clock was behind UTC.
                            toCalendarDateString(usReleaseDateStr),
                            toCalendarDateString(internationalReleaseDateStr),
                            newPosterUrl,
                            newTitle,
                            movie.TMDBId || movie.tmdbid
                        ]);

                        console.log(`Cron Updated: ${movie.Title || movie.title}`);
                    }
                }
            } catch (err) {
                console.error(`Cron Error updating TMDB ID ${movie.TMDBId}:`, err);
            }
            await new Promise(resolve => setTimeout(resolve, 300));
        }
        console.log('Cron Job: Movie Sync Finished.');
    } catch (err) {
        console.error('Critical Cron Failure:', err);
    } finally {
        syncInProgress = false;
    }
}