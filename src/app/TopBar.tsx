export default function TopBar({ title }: { title: string }) {
  return (
    <header className="topbar">
      <a href="#/">All books</a>
      <h1 className="topbar-title">{title}</h1>
      <span className="topbar-status">Saved on this device</span>
    </header>
  );
}
