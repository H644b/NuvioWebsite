import { ProfileSelectionScreen } from './ProfileSelectionScreen';

export function ProfileGateModal({ onClose }: { onClose: () => void }) {
  return <ProfileSelectionScreen onClose={onClose} />;
}
