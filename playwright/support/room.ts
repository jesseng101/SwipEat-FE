import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';

import {
  CreateRoomScreen,
  CriteriaScreen,
  DeckScreen,
  JoinRoomScreen,
  LobbyScreen,
  StatusScreen,
  type CriteriaChoices,
} from '../pages/screens';

/**
 * One person in a room: an isolated browser context (own storage → own EPIC 1 session), so
 * several participants can use the same site at the same time like separate phones.
 */
export class Participant {
  readonly lobby: LobbyScreen;
  readonly criteria: CriteriaScreen;
  readonly status: StatusScreen;
  readonly deck: DeckScreen;
  /** Paths the page went through, for failure messages. */
  readonly visited: string[] = [];

  private constructor(
    readonly nickname: string,
    readonly context: BrowserContext,
    readonly page: Page,
  ) {
    this.lobby = new LobbyScreen(page);
    this.criteria = new CriteriaScreen(page);
    this.status = new StatusScreen(page);
    this.deck = new DeckScreen(page);
  }

  static async open(
    browser: Browser,
    nickname: string,
    options: { viewport?: { width: number; height: number } } = {},
  ): Promise<Participant> {
    const context = await browser.newContext({ viewport: options.viewport });
    const participant = new Participant(nickname, context, await context.newPage());
    participant.page.on('framenavigated', (frame) => {
      if (frame === participant.page.mainFrame())
        participant.visited.push(frame.url().replace(/^https?:\/\/[^/]+/, ''));
    });
    return participant;
  }

  /** Another tab of the same session (shares storage with the first page). */
  async newTab(): Promise<Page> {
    return this.context.newPage();
  }

  async close(): Promise<void> {
    await this.context.close();
  }
}

export interface RoomOptions {
  host: string;
  guests: string[];
  preset: string;
}

/** A room with one Host and several Guests, all sitting in the Lobby. */
export class Room {
  readonly code: string;
  readonly host: Participant;
  readonly guests: Participant[];

  private constructor(
    private readonly browser: Browser,
    code: string,
    host: Participant,
  ) {
    this.code = code;
    this.host = host;
    this.guests = [];
  }

  static async open(browser: Browser, options: RoomOptions): Promise<Room> {
    const host = await Participant.open(browser, options.host);
    const code = await new CreateRoomScreen(host.page).createRoom(options.host, options.preset);
    const room = new Room(browser, code, host);
    for (const nickname of options.guests) await room.join(nickname);
    return room;
  }

  /** A new person opens the invite link and joins (also used for late joiners mid-round). */
  async join(nickname: string): Promise<Participant> {
    const guest = await Participant.open(this.browser, nickname);
    await new JoinRoomScreen(guest.page).join(this.code, nickname);
    this.guests.push(guest);
    return guest;
  }

  get everyone(): Participant[] {
    return [this.host, ...this.guests];
  }

  /** The Host starts Context Collection; every roster member lands on the criteria form. */
  async startRound(members: Participant[] = this.everyone): Promise<void> {
    await this.host.lobby.start();
    for (const member of members) {
      await member.page.waitForURL(new RegExp(`/room/${this.code}/criteria`));
      await expect(member.criteria.form).toBeVisible();
    }
  }

  async submitCriteria(who: Participant, choices: CriteriaChoices): Promise<void> {
    await who.criteria.fill(choices);
    await who.criteria.submit();
    await who.page
      .waitForURL(new RegExp(`/room/${this.code}/status`))
      .catch(async (error: unknown) => {
        const saveStatus = await who.criteria.saveStatus.innerText().catch(() => '(none)');
        const errors = await who.page
          .getByRole('alert')
          .allInnerTexts()
          .catch(() => []);
        throw new Error(
          `${who.nickname} did not reach the status screen after Submit. URL: ${who.page.url()}. ` +
            `Save status: "${saveStatus}". Alerts: ${JSON.stringify(errors)}. Visited: ${who.visited.join(' → ')}`,
          { cause: error },
        );
      });
  }

  async closeAll(): Promise<void> {
    await Promise.all(this.everyone.map((person) => person.close()));
  }
}

/** Valid criteria with no hard constraint: radius 3 km around HCMUT gives more than 20 places. */
export const OPEN_CRITERIA: CriteriaChoices = {
  radius: '3 km',
  budget: 'No preference',
  cuisines: ['No preference'],
};
