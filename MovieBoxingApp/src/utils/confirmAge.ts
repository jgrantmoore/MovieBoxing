import { Alert } from 'react-native';

/**
 * MB-068. The 13+ confirmation for the social sign-up paths.
 *
 * WHY THIS IS NOT A SCREEN
 * ------------------------
 * Email registration asks with a checkbox, inline, before anything happens.
 * Google and Apple cannot: the app does not know whether somebody is new
 * until the API has seen the provider token and said so. Asking everyone up
 * front would mean re-asking existing users their age every time they signed
 * in, which is both useless and the kind of thing people complain about.
 *
 * So the API refuses to CREATE an account without the confirmation, and this
 * is what the screens show when it does. By then the user has already
 * authorized with Apple or Google, so this is one extra tap on the one
 * occasion it applies - their first sign-in - and never again.
 *
 * ONE COPY OF THE WORDING, deliberately. It has to say the same thing as the
 * checkbox in register.tsx, and two screens call this. MB-019 and MB-048 are
 * both in the backlog because the same rule was written out more than once
 * and the copies stopped agreeing.
 */

export const MINIMUM_AGE = 13;

/**
 * Asks, and resolves what the user said. Never rejects: a dismissed alert is
 * a "no", not an error, and the caller treats it as an abandoned sign-up.
 */
export function confirmAge(): Promise<boolean> {
    return new Promise(resolve => {
        Alert.alert(
            'One more thing',
            `You must be at least ${MINIMUM_AGE} years old to create a MovieBoxing account.`,
            [
                // `cancelable` is false and this is the explicit way out, so
                // there is always a visible "no". An age prompt that can only
                // be answered one way is not a question.
                { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
                { text: `I am ${MINIMUM_AGE} or older`, onPress: () => resolve(true) },
            ],
            { cancelable: false },
        );
    });
}
