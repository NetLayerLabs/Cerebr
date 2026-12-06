import { useEffect, useState } from 'react'

/** Top-level views (hash routes). The sidebar (components/Sidebar.tsx) lists them and their sub-pages; labels are i18n keys `nav.<id>` (core namespace). */
export const VIEWS = [
  ['processor', 'Processor'],
  ['studio', 'Circuit Studio'],
  ['train', 'Train'],
  ['playground', 'Inference'],
  ['arena', 'Arena'],
  ['gallery', 'Gallery'],
  ['agent', 'Agent'],
  ['models', 'Models'],
  ['tools', 'Tools'],
] as const
export type View = (typeof VIEWS)[number][0]

export type Route = { view: View; arg?: string }

function parse(): Route {
  // A query inside the hash (#tools/verify?tx=0x…) is not part of the route; VerifyTool reads it itself.
  const [v, arg] = window.location.hash.replace(/^#\/?/, '').split('?')[0].split('/')
  const view = (VIEWS.find(([id]) => id === v)?.[0] ?? 'processor') as View
  return { view, arg: arg || undefined }
}

/** Hash routes inside /app: #processor, #studio[/<catalogId>], #train[/<arg>], #playground/<circuitId>, #arena[/<gameId>], #gallery, #agent,
 * #models[/<circuitId>|bounties|earnings], #tools[/verify|brain|risk|spam|compose|policy|guard|launch|embed|dev]. */
export function useRoute(): Route {
  const [r, setR] = useState(parse)
  useEffect(() => {
    const on = () => {
      setR(parse())
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return r
}

export const href = (view: View, arg?: string | bigint) => `#${view}${arg !== undefined ? `/${arg}` : ''}`
