import { createContext, useContext } from 'react';

import { connectLobby, type LobbySocket } from './socket';

export function createRoomTransport() {
  let connection:
    | { token: string; socket: LobbySocket; connectedOnce: boolean; onConnect: () => void }
    | undefined;
  function disconnect() {
    if (!connection) return;
    connection.socket.off('connect', connection.onConnect);
    connection.socket.disconnect();
    connection = undefined;
  }
  return {
    socketFor(token: string) {
      if (connection?.token !== token) {
        disconnect();
        const socket = connectLobby(token);
        const entry = { token, socket, connectedOnce: socket.connected, onConnect: () => {} };
        entry.onConnect = () => {
          entry.connectedOnce = true;
        };
        socket.on('connect', entry.onConnect);
        connection = entry;
      }
      return connection.socket;
    },
    isReconnecting: () => Boolean(connection?.connectedOnce && !connection.socket.connected),
    disconnect,
  };
}

export const RoomTransportContext = createContext<ReturnType<typeof createRoomTransport> | null>(
  null,
);
export const useRoomTransport = () => useContext(RoomTransportContext);
