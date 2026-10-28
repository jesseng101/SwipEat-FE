import { expect, type Locator, type Page } from '@playwright/test';

/** Create Room screen (`/create`, WF-02 of EPIC 1). */
export class CreateRoomScreen {
  constructor(private readonly page: Page) {}

  async createRoom(nickname: string, presetLabel: string): Promise<string> {
    await this.page.goto('/create');
    await this.page.locator('#nickname').fill(nickname);
    await this.page.getByRole('button', { name: presetLabel }).click();
    await this.page.getByRole('button', { name: 'Create room' }).click();
    await this.page.waitForURL(/\/room\/[A-Z0-9]{6}/);
    return /\/room\/([A-Z0-9]{6})/.exec(this.page.url())![1]!;
  }
}

/** Join Room screen (`/join/:roomCode`). */
export class JoinRoomScreen {
  constructor(private readonly page: Page) {}

  async join(roomCode: string, nickname: string): Promise<void> {
    await this.page.goto(`/join/${roomCode}`);
    await this.page.locator('#join-nickname').fill(nickname);
    await this.page.getByRole('button', { name: 'Join room' }).click();
    await this.page.waitForURL(new RegExp(`/room/${roomCode}`));
  }
}

/** Lobby (`/room/:roomCode`, WF-01): the Start Context Collection entry point. */
export class LobbyScreen {
  constructor(private readonly page: Page) {}

  get startButton(): Locator {
    return this.page.getByTestId('start-context-button');
  }
  get startReason(): Locator {
    return this.page.locator('#start-context-reason');
  }
  get guestWaitingMessage(): Locator {
    return this.page.getByTestId('guest-waiting-message');
  }
  get participants(): Locator {
    return this.page.getByRole('list', { name: 'Participants' });
  }

  async start(): Promise<void> {
    await expect(this.startButton).toBeEnabled();
    await this.startButton.click();
  }
}

export interface CriteriaChoices {
  radius: string;
  budget: string;
  cuisines: string[];
  dietary?: string[];
  allergies?: string[];
}

/** Personal criteria form (`/room/:roomCode/criteria`, WF-02). */
export class CriteriaScreen {
  constructor(private readonly page: Page) {}

  get form(): Locator {
    return this.page.getByTestId('criteria-form');
  }
  get submitButton(): Locator {
    return this.page.getByTestId('criteria-submit');
  }
  get saveDraftButton(): Locator {
    return this.page.getByTestId('criteria-save-draft');
  }
  get saveStatus(): Locator {
    return this.page.getByTestId('criteria-save-status');
  }

  field(name: 'radiusKm' | 'budget' | 'cuisines' | 'dietary' | 'allergies'): Locator {
    return this.page.getByTestId(`criteria-${name}`);
  }

  /** Clicks the visible label of a native radio / checkbox inside one criteria group. */
  async choose(
    name: 'radiusKm' | 'budget' | 'cuisines' | 'dietary' | 'allergies',
    label: string,
  ): Promise<void> {
    const group = this.field(name);
    // `has` is matched inside each label, so the inner locator must not repeat the group chain.
    const input = this.page.getByRole(
      name === 'radiusKm' || name === 'budget' ? 'radio' : 'checkbox',
      {
        name: label,
        exact: true,
      },
    );
    await group.locator('label').filter({ has: input }).click();
  }

  /** Ticks an option and checks that it sticks: a live update must not reset the form. */
  async select(
    name: 'radiusKm' | 'budget' | 'cuisines' | 'dietary' | 'allergies',
    label: string,
  ): Promise<void> {
    await this.choose(name, label);
    await expect(
      this.field(name).getByRole(name === 'radiusKm' || name === 'budget' ? 'radio' : 'checkbox', {
        name: label,
        exact: true,
      }),
    ).toBeChecked();
  }

  async fill(choices: CriteriaChoices): Promise<void> {
    await this.select('radiusKm', choices.radius);
    await this.select('budget', choices.budget);
    for (const cuisine of choices.cuisines) await this.select('cuisines', cuisine);
    for (const value of choices.dietary ?? []) await this.select('dietary', value);
    for (const value of choices.allergies ?? []) await this.select('allergies', value);
  }

  async submit(): Promise<void> {
    await this.submitButton.click();
  }
}

/** Group completion status (`/room/:roomCode/status`, WF-03 to WF-06). */
export class StatusScreen {
  constructor(private readonly page: Page) {}

  get root(): Locator {
    return this.page.getByTestId('group-status-page');
  }
  get participants(): Locator {
    return this.page.getByTestId('group-participants');
  }
  get generateButton(): Locator {
    return this.page.getByTestId('group-generate');
  }
  get cancelButton(): Locator {
    return this.page.getByTestId('group-cancel');
  }
  get noMatchTitle(): Locator {
    return this.page.getByRole('heading', {
      name: 'No place fits the group’s constraints',
    });
  }
  get reviewCriteriaLink(): Locator {
    return this.page.getByRole('link', { name: 'Review My Criteria' });
  }
  get editCriteriaLink(): Locator {
    return this.page.getByRole('link', { name: 'Edit My Criteria' });
  }

  row(nickname: string): Locator {
    return this.participants.getByRole('listitem').filter({ hasText: nickname });
  }

  async expectStatus(nickname: string, status: string): Promise<void> {
    await expect(this.row(nickname)).toContainText(status);
  }

  /** Proceed (some participants still pending) shows a confirmation dialog first. */
  proceedDialog(): Locator {
    return this.page.getByRole('dialog');
  }
}

/** Master Deck hand-off (`/room/:roomCode/deck`). */
export class DeckScreen {
  constructor(private readonly page: Page) {}

  get root(): Locator {
    return this.page.getByTestId('deck-ready-page');
  }
  get demoNotice(): Locator {
    return this.page.getByRole('complementary', { name: 'Demo data notice' });
  }

  /** Place ids in deck order. */
  async placeIds(): Promise<string[]> {
    await expect(this.root).toBeVisible();
    return this.page
      .locator('[data-place-id]')
      .evaluateAll((items) => items.map((item) => item.getAttribute('data-place-id') ?? ''));
  }

  async size(): Promise<number> {
    const text = await this.root
      .getByText(/eligible places?/)
      .first()
      .innerText();
    return Number(/(\d+)/.exec(text)![1]);
  }
}
