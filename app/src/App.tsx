import { useCpu, useNet } from './hooks/useCpu.ts'
import { useRoute } from './hooks/useRoute.ts'
import { AppNav } from './components/Sidebar.tsx'
import { SiteFooter } from './components/SiteFooter.tsx'
import { Toasts } from './components/Toasts.tsx'
import { ProcessorView } from './views/ProcessorView.tsx'
import { StudioView } from './views/StudioView.tsx'
import { PlaygroundView } from './views/PlaygroundView.tsx'
import { GalleryView } from './views/GalleryView.tsx'
import { TrainView } from './views/TrainView.tsx'
import { ArenaView } from './views/ArenaView.tsx'
import { AgentView } from './views/AgentView.tsx'
import { ModelsView } from './views/ModelsView.tsx'
import { ToolsView } from './views/ToolsView.tsx'
import { useT } from './i18n/index.tsx'

export function App() {
  const route = useRoute()
  const { chain } = useNet()
  const { cfg, cpu, error } = useCpu()
  const t = useT()

  return (
    <div className="shell">
      <div className="bg-grid" aria-hidden />
      <AppNav route={route} />
      <div className="content">
        <main>
          {!cfg ? (
            <div className="card notice">
              <h2>{t('app.noCpu', { chain: chain?.name ?? t('app.thisNetwork') })}</h2>
              <p className="muted">{t('app.noCpuBody')}</p>
            </div>
          ) : error && !cpu ? (
            <div className="card notice">
              <h2>{t('app.readFail')}</h2>
              <p className="muted small mono">{error.message.split('\n')[0]}</p>
            </div>
          ) : route.view === 'studio' ? (
            <StudioView key={route.arg} initial={route.arg} />
          ) : route.view === 'playground' ? (
            <PlaygroundView key={route.arg} circuitId={route.arg} />
          ) : route.view === 'train' ? (
            <TrainView key={route.arg} arg={route.arg} />
          ) : route.view === 'arena' ? (
            <ArenaView key={route.arg} arg={route.arg} />
          ) : route.view === 'agent' ? (
            <AgentView />
          ) : route.view === 'models' ? (
            <ModelsView key={route.arg} arg={route.arg} />
          ) : route.view === 'tools' ? (
            <ToolsView key={route.arg} arg={route.arg} />
          ) : route.view === 'gallery' ? (
            <GalleryView />
          ) : (
            <ProcessorView />
          )}
        </main>
        <SiteFooter />
      </div>
      <Toasts />
    </div>
  )
}
