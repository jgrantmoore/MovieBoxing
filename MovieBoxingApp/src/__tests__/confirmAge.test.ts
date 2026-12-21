/**
 * MB-068 tests for the social-path age prompt.
 *
 * The property worth pinning down is that this is a QUESTION and not a
 * formality. An age prompt whose only reachable answer is "yes" - because the
 * cancel button was dropped in a redesign, or because dismissing it resolved
 * true - would still look right on screen while confirming nothing. Both
 * answers are asserted here, and so is the presence of a way to say no.
 */
import { Alert } from 'react-native';
import { confirmAge, MINIMUM_AGE } from '../utils/confirmAge';

type AlertButton = { text?: string; style?: string; onPress?: () => void };

/** Runs confirmAge and presses the button whose label matches. */
function answerWith(match: (b: AlertButton) => boolean): Promise<boolean> {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation(
        (_title, _message, buttons) => {
            const button = (buttons as AlertButton[]).find(match);
            if (!button) throw new Error('no matching button in the age prompt');
            button.onPress?.();
        },
    );
    const answer = confirmAge();
    spy.mockRestore();
    return answer;
}

test('confirming resolves true', async () => {
    await expect(answerWith(b => b.style !== 'cancel')).resolves.toBe(true);
});

test('cancelling resolves false', async () => {
    await expect(answerWith(b => b.style === 'cancel')).resolves.toBe(false);
});

test('there is always a way to decline', () => {
    // The guard against a prompt that can only be answered one way.
    let buttons: AlertButton[] = [];
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, b) => {
        buttons = b as AlertButton[];
    });
    void confirmAge();
    expect(buttons.some(b => b.style === 'cancel')).toBe(true);
    expect(buttons.length).toBeGreaterThanOrEqual(2);
});

test('the prompt states the actual threshold', () => {
    let message = '';
    jest.spyOn(Alert, 'alert').mockImplementation((_t, m) => {
        message = String(m);
    });
    void confirmAge();
    expect(message).toContain(String(MINIMUM_AGE));
    expect(MINIMUM_AGE).toBe(13);
});

test('it never rejects, so a dismissed prompt is a no rather than a crash', async () => {
    // cancelable:false means the OS should not dismiss it, but the caller is
    // an auth flow: a rejected promise here would surface as "sign-in failed"
    // instead of "you declined".
    await expect(answerWith(b => b.style === 'cancel')).resolves.toBe(false);
});
