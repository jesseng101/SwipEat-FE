import { test as base } from '@playwright/test';

import { Room, type RoomOptions } from './room';

/** `openRoom` creates a room with its participants and closes every browser context afterwards. */
export const test = base.extend<{ openRoom: (options: RoomOptions) => Promise<Room> }>({
  openRoom: async ({ browser }, use) => {
    const rooms: Room[] = [];
    try {
      await use(async (options) => {
        const room = await Room.open(browser, options);
        rooms.push(room);
        return room;
      });
    } finally {
      for (const room of rooms) await room.closeAll().catch(() => undefined);
    }
  },
});

export { expect } from '@playwright/test';
