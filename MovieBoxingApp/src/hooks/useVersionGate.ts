import { useEffect, useState } from 'react';
import * as Application from 'expo-application';

import { API_BASE } from '@/src/config';
import { storage } from '@/src/utils/storage';
import {
    evaluateVersionGate,
    parseAppConfig,
    parseCurrentBuild,
    type GateVerdict,
    type RemoteAppConfig,
} from '@/src/utils/versionGate';

/**
 * MB-056. Asks the API at launch whether this build is still supported.
 *
 * THE VERDICT STARTS AT 'ok' AND ONLY EVER TIGHTENS FROM AN ANSWER WE ACTUALLY
 * GOT. Nothing here can block on a timeout, a parse failure, an outage or a
 * flight with no signal - the app simply starts. That is not defensiveness for
 * its own sake: the gate is the mechanism for reaching installed builds, so a
 * gate that wrongly closes is the one bug that cannot be fixed by shipping.
 *
 * The cached answer is applied first so a cold start never waits on the
 * network, then a fresh answer replaces it when one arrives.
 */

const CACHE_KEY = 'versionGateConfig';

/**
 * Short on purpose. This runs while the user is looking at the splash screen,
 * and the cost of giving up early is only that the gate applies one launch
 * later than it could have.
 */
const FETCH_TIMEOUT_MS = 3000;

async function readCachedConfig(): Promise<RemoteAppConfig | null> {
    try {
        const raw = await storage.getItemAsync(CACHE_KEY);
        if (!raw) return null;
        // Parsed through the same validator as a live response: a cache
        // written by an older build is just as untrusted as the wire.
        return parseAppConfig(JSON.parse(raw));
    } catch {
        return null;
    }
}

async function fetchConfig(): Promise<RemoteAppConfig | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
        // A plain fetch rather than the api client: this endpoint is
        // unauthenticated, and a build old enough to be blocked may be too old
        // to hold a valid session. Going through the client would drag the
        // refresh-and-sign-out machinery into a call that needs none of it.
        const response = await fetch(`${API_BASE}/config`, { signal: controller.signal });
        if (!response.ok) return null;
        return parseAppConfig(await response.json());
    } catch {
        // Offline, timed out, or the body was not JSON. All the same here.
        return null;
    } finally {
        clearTimeout(timer);
    }
}

export interface VersionGate {
    verdict: GateVerdict;
    storeUrl: string | null;
}

export function useVersionGate(): VersionGate {
    const [gate, setGate] = useState<VersionGate>({ verdict: 'ok', storeUrl: null });

    useEffect(() => {
        let cancelled = false;

        const currentBuild = parseCurrentBuild(Application.nativeBuildVersion);

        const apply = (config: RemoteAppConfig | null) => {
            if (cancelled || config === null) return;
            setGate({
                verdict: evaluateVersionGate(currentBuild, config),
                storeUrl: config.storeUrl,
            });
        };

        (async () => {
            apply(await readCachedConfig());

            const fresh = await fetchConfig();
            if (cancelled || fresh === null) return;

            apply(fresh);
            try {
                await storage.setItemAsync(CACHE_KEY, JSON.stringify(fresh));
            } catch {
                // A cache that will not write costs one network call next
                // launch. Not worth surfacing.
            }
        })();

        return () => { cancelled = true; };
    }, []);

    return gate;
}
