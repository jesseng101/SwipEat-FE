import { useParams } from 'react-router-dom';

import { PagePlaceholder } from '../components/PagePlaceholder';

export function LobbyPage() {
  const { roomCode } = useParams<{ roomCode: string }>();

  return (
    <PagePlaceholder title="Lobby" wireframe="WF-04">
      <p className="font-mono text-lg tracking-widest">{roomCode?.toUpperCase()}</p>
    </PagePlaceholder>
  );
}
