## Movie Detail Page Feature

**Goal:** Implement a dedicated, tabbed, full-page view for displaying comprehensive movie details when a movie is selected.

**Architecture & Implementation Plan:**

1.  **Component Identification:** Identify the main component in `MovieBoxingApp`'s routing structure (likely under `app/(tabs)/`) that will serve as the wrapper for the new detail page.
2.  **Routing Setup:** Create a new route (e.g., `app/(tabs)/movie/[id]/page.tsx`) to handle navigation to the detail view based on the movie ID.
3.  **Detail View Implementation:** Create a new component, `MovieDetailView`, to implement the required "Dedicated Full Page View" layout.
4.  **Data Organization:** Implement "Tabbed View" logic within `MovieDetailView` to organize all movie information (e.g., Overview, Cast, Reviews tabs).
5.  **Data Service Update:** Modify `movieService.ts` to expose a function that retrieves all necessary, consolidated movie data for a given ID, merging local store data with external TMDB fetching if required.
6.  **UI Integration:** Integrate the new view into the main application flow and ensure all existing local data fields (Title, BoxOffice, Dates, PosterUrl) are displayed correctly in the new view.

## OpenWork Setup

- Ensure `openwork.json` includes plugin paths for local skills
- Use `openwork_docs_search` for product questions before inspecting implementation code
- Prefer organization apps and connections listed in `Settings > Library` over adding custom MCP servers
- For website tools, use `browser_observe` first to discover available actions

## Key Files

- `app/(tabs)/movie/[id]/page.tsx`: New route for movie details
- `MovieDetailView.tsx`: Tabbed layout component
- `movieService.ts`: Data consolidation logic
- `opencode.json`: Skill/plugin configuration

## Workflows

1. Implement routing with `app/(tabs)/movie/[id]/page.tsx`
2. Create `MovieDetailView` with tabbed UI structure
3. Update `movieService.ts` for data merging
4. Verify UI integration with existing data fields

## Tips

- Use `glob` to find related files before editing
- When modifying `movieService.ts`, ensure TMDB API credentials are securely managed
- For complex UI interactions, use `browser_act` with proper observation IDs