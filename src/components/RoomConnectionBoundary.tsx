import { useEffect, useState } from 'react';
import { Outlet, useParams } from 'react-router-dom';

import { createRoomTransport, RoomTransportContext } from '../lib/room-transport';

/** Keep one transport while sibling Lobby/round routes exchange their observers. */
export function RoomConnectionBoundary() {
  const { roomCode } = useParams();
  return <RoomConnection key={roomCode?.trim().toUpperCase()} />;
}

function RoomConnection() {
  const [transport] = useState(createRoomTransport);
  useEffect(() => () => transport.disconnect(), [transport]);
  return (
    <RoomTransportContext.Provider value={transport}>
      <Outlet />
    </RoomTransportContext.Provider>
  );
}
