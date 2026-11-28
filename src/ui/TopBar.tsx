import { Icon } from './icons';

export function TopBar({ title, badges, children }: { title?: string; badges?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="topbar">
      <h1 className="brand">
        <Icon.logo />
        OFFCUT
      </h1>
      <span className="divider" />
      <span className="project-title">{title ?? 'New collage'}</span>
      {badges}
      <span className="spacer" />
      {children}
    </header>
  );
}
