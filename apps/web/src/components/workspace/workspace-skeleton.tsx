export function WorkspaceSkeleton() {
  return (
    <div className="workspace" role="status" aria-label="Opening the song">
      <div className="workspace-header">
        <div className="skeleton h-9 w-64" />
      </div>
      <div className="workspace-main">
        <div className="workspace-side">
          <div className="skeleton h-44" />
        </div>
        <div className="skeleton h-full" />
      </div>
      <div className="workspace-dock">
        <div className="skeleton h-24" />
      </div>
    </div>
  );
}
