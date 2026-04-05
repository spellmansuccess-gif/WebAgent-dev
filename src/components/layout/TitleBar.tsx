import React from 'react'

export function TitleBar(): React.JSX.Element {
  return (
    <header
      className="h-11 bg-bg-secondary border-b border-border-default flex items-center px-4 flex-shrink-0 drag-region"
    >
      {/* Space for native macOS traffic lights (positioned at x:16, y:16) */}
      <div className="w-[70px] flex-shrink-0 no-drag-region" />

      <div className="flex-1 flex items-center justify-center">
        <span className="text-xs font-medium tracking-widest uppercase select-none no-drag-region text-text-tertiary">
          Web<span className="text-cyan-400">Agent</span>
        </span>
      </div>

      <div className="w-[70px]" />
    </header>
  )
}
