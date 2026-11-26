import { expect, test, type Page } from '@playwright/test';
import { Redis } from 'ioredis';
import { E2E_REDIS_URL } from '../playwright.config';
import { registerViaUi } from './helpers';

// The live interview, offline: the fake interviewer (INTERVIEW_MODEL=fake) and an in-memory repo on the server;
// Chromium's fake camera and microphone; and stand-ins for the two speech APIs that need the network.

test.beforeEach(async () => {
  const redis = new Redis(E2E_REDIS_URL);
  const keys = await redis.keys('rl:*');
  if (keys.length) await redis.del(...keys);
  await redis.quit();
});

/** SpeechRecognition and speechSynthesis stand-ins, installed before the app loads. */
async function stubSpeech(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;

    // Recognition: `__graveSpeech.say(text)` plays an utterance (interim, then final) into the running session.
    class FakeSpeechRecognition {
      continuous = false;
      interimResults = false;
      lang = '';
      running = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        this.running = true;
        sessions.add(this);
      }
      stop() {
        this.finish();
      }
      abort() {
        this.finish();
      }
      finish() {
        if (!this.running) return;
        this.running = false;
        sessions.delete(this);
        setTimeout(() => this.onend?.(), 0);
      }
    }
    const sessions = new Set<FakeSpeechRecognition>();
    const emit = (rec: FakeSpeechRecognition, transcript: string, isFinal: boolean) => {
      const result = Object.assign([{ transcript }], { isFinal });
      rec.onresult?.({ resultIndex: 0, results: [result] });
    };
    w.SpeechRecognition = FakeSpeechRecognition;
    w.__graveSpeech = {
      listening: () => [...sessions].some((r) => r.running),
      async say(text: string) {
        const deadline = Date.now() + 8000;
        while (![...sessions].some((r) => r.running)) {
          if (Date.now() > deadline) throw new Error('nothing is listening');
          await new Promise((r) => setTimeout(r, 50));
        }
        const rec = [...sessions].find((r) => r.running)!;
        emit(
          rec,
          text
            .split(' ')
            .slice(0, Math.ceil(text.split(' ').length / 2))
            .join(' '),
          false,
        );
        await new Promise((r) => setTimeout(r, 80));
        emit(rec, text, true);
      },
    };

    // Synthesis: each utterance "plays" for 50 ms, with a word boundary and an end.
    const spoken: string[] = [];
    w.__graveSpoken = spoken;
    w.SpeechSynthesisUtterance = class {
      text: string;
      voice: unknown = null;
      lang = '';
      rate = 1;
      volume = 1;
      onstart: ((e: unknown) => void) | null = null;
      onboundary: ((e: unknown) => void) | null = null;
      onend: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    };
    const voices = [
      { name: 'Fake Voice', lang: 'en-US', default: true, localService: true, voiceURI: 'fake' },
    ];
    const timers = new Set<ReturnType<typeof setTimeout>>();
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speaking: false,
        pending: false,
        paused: false,
        getVoices: () => voices,
        addEventListener() {},
        removeEventListener() {},
        pause() {},
        resume() {},
        cancel() {
          timers.forEach(clearTimeout);
          timers.clear();
        },
        speak(u: {
          text: string;
          onstart?: (e: unknown) => void;
          onboundary?: (e: unknown) => void;
          onend?: (e: unknown) => void;
        }) {
          if (u.text.trim()) spoken.push(u.text);
          const at = (ms: number, fn: () => void) => {
            const t = setTimeout(() => {
              timers.delete(t);
              fn();
            }, ms);
            timers.add(t);
          };
          at(5, () => u.onstart?.({}));
          at(15, () => u.onboundary?.({ charIndex: 0, charLength: 5 }));
          at(50, () => u.onend?.({}));
        },
      },
    });
  });
}

async function startSession(page: Page) {
  await registerViaUi(page, `room${Date.now() % 100000}`);
  await page.goto('/interviews/github');
  await page
    .getByLabel('GitHub repository URL')
    .fill('https://github.com/grave-fixtures/express-api');
  await page.getByTestId('start-live').click();
  await expect(page).toHaveURL(/\/interviews\/github\/live\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'Get ready for your interview' })).toBeVisible();
}

const said = (page: Page, text: string) =>
  page.evaluate(
    (t) =>
      (window as unknown as { __graveSpeech: { say(t: string): Promise<void> } }).__graveSpeech.say(
        t,
      ),
    text,
  );

const orb = (page: Page) => page.getByTestId('orb-state');

test('a spoken interview: green room, greeting, a file opens with its lines, answers round-trip, refresh keeps the transcript', async ({
  page,
}) => {
  await stubSpeech(page);
  await startSession(page);

  // green room: the analysis runs meanwhile; devices are checked
  await page.getByRole('button', { name: 'Allow microphone and camera' }).click();
  await expect(page.getByTestId('self-view')).toBeVisible();
  await expect(page.getByTestId('level-meter')).toBeVisible();
  await expect(page.getByText(/We can hear you|Say something to test it/)).toBeVisible();
  await page.getByRole('button', { name: 'Play test voice' }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { __graveSpoken: string[] }).__graveSpoken.join(' '),
      ),
    )
    .toContain('This is how I will sound');
  await page.getByRole('button', { name: /Test it: say/ }).click();
  await said(page, 'ready');
  await expect(page.getByTestId('probe-result')).toContainText('Heard you');

  const start = page.getByTestId('start-interview');
  await expect(start).toBeEnabled({ timeout: 60_000 });
  await start.click();

  // the greeting appears as a caption and is spoken
  const caption = page.getByTestId('caption-interviewer');
  await expect(caption).toContainText("Hi, I'm Grave", { timeout: 15_000 });
  await expect(orb(page)).toHaveText(/Listening/, { timeout: 15_000 });

  // an intro (the answer is sent on its own after the silence and the countdown)
  await said(page, 'Hello I am a backend developer who builds queue services');
  await expect(page.getByTestId('caption-you')).toContainText('backend developer');
  await expect(caption).toContainText("Let's look at", { timeout: 30_000 });

  // the interviewer opened a file: the sidebar shows it, with lines highlighted
  await expect(page.getByTestId('opened-banner')).toContainText('Interviewer opened');
  await expect(page.locator('.room-hl-line').first()).toBeVisible({ timeout: 30_000 });

  // a spoken answer gets a follow-up that quotes it
  await expect(orb(page)).toHaveText(/Listening/, { timeout: 15_000 });
  await said(page, 'I used a retry loop because jobs can fail halfway');
  await page.getByTestId('done-button').click();
  await expect(caption).toContainText('You mentioned retry', { timeout: 30_000 });

  // the transcript has both sides
  await page.getByRole('tab', { name: 'Transcript' }).click();
  await expect(page.getByTestId('turn-interviewer').first()).toContainText("Hi, I'm Grave");
  await expect(page.getByTestId('transcript')).toContainText('I used a retry loop');

  // refresh: back through the green room, then the transcript is still there
  await page.reload();
  await page.getByRole('button', { name: 'Allow microphone and camera' }).click();
  await expect(page.getByRole('button', { name: 'Rejoin by typing' })).toBeEnabled();
  await page.getByRole('button', { name: 'Rejoin by typing' }).click();
  await page.getByRole('tab', { name: 'Transcript' }).click();
  await expect(page.getByTestId('transcript')).toContainText("Hi, I'm Grave");
  await expect(page.getByTestId('transcript')).toContainText('You mentioned retry');
  // and the file the interviewer last opened is open again
  await page.getByRole('tab', { name: 'Code' }).click();
  await expect(page.getByTestId('opened-banner')).toContainText('Interviewer opened');

  // typed answers: the follow-up arrives, then the closing words end the interview
  const box = page.getByLabel('Type your answer');
  await expect(box).toBeEnabled({ timeout: 15_000 });
  await box.fill('We keep orders in memory and cache the lookups');
  await box.press('Enter');
  await expect(page.getByTestId('caption-interviewer')).toContainText('You mentioned', {
    timeout: 30_000,
  });
  await expect(box).toBeEnabled({ timeout: 15_000 });
  await box.fill('Nothing else from me today');
  await box.press('Enter');
  await expect(page.getByTestId('room-ended')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'See the written questions' })).toBeVisible();
});

test('End closes the interview and the page shows its transcript afterwards', async ({ page }) => {
  await stubSpeech(page);
  await startSession(page);
  await page.getByRole('button', { name: 'Allow microphone and camera' }).click();
  await expect(page.getByTestId('start-interview')).toBeEnabled({ timeout: 60_000 });
  await page.getByTestId('start-interview').click();
  await expect(page.getByTestId('caption-interviewer')).toContainText("Hi, I'm Grave", {
    timeout: 15_000,
  });
  await expect(orb(page)).toHaveText(/Listening/, { timeout: 15_000 });

  await page.getByRole('button', { name: 'End', exact: true }).click();
  await page.getByRole('button', { name: 'End', exact: true }).click();
  await expect(page.getByTestId('room-ended')).toBeVisible();

  await page.reload();
  await expect(page.getByTestId('ended-transcript')).toContainText("Hi, I'm Grave");
});

test('a blocked microphone still allows a typed interview', async ({ page }) => {
  await stubSpeech(page);
  await page.addInitScript(() => {
    const denied = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: denied,
    });
  });
  await startSession(page);

  await page.getByRole('button', { name: 'Allow microphone and camera' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'blocked the microphone' })).toBeVisible();
  // talking is not possible, typing is
  await expect(page.getByTestId('start-interview')).toBeDisabled();
  const typed = page.getByTestId('start-typed');
  await expect(typed).toBeEnabled({ timeout: 60_000 });
  await typed.click();

  await expect(page.getByTestId('caption-interviewer')).toContainText("Hi, I'm Grave", {
    timeout: 15_000,
  });
  const box = page.getByLabel('Type your answer');
  await expect(box).toBeEnabled({ timeout: 15_000 });
  await box.fill('Doing well, thanks. I build backend services.');
  await box.press('Enter');
  await expect(page.getByTestId('opened-banner')).toContainText('Interviewer opened', {
    timeout: 30_000,
  });
  await expect(page.locator('.room-hl-line').first()).toBeVisible({ timeout: 30_000 });
});
