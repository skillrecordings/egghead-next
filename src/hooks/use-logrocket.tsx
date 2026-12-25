import * as React from 'react'
import {Viewer} from '../types'
import {useViewer} from '../context/viewer-context'
import {allowsThirdPartyScripts} from '@/utils/one-time-address'

// Importing it adds its script to the page, so only do that to use it.
let LogRocket: typeof import('logrocket') | undefined

export const logRocketIdentify = (id: string, options?: any) => {
  console.debug(`log rocket identify ${id}`)
  if (id && LogRocket) {
    LogRocket.identify(id, {
      ...(!!options && options),
    })
  }
}

type LogRocketContextValue = {
  identified: Viewer | boolean
  identifyViewer: (viewer: Viewer) => void
  initialized: boolean
  setEnabled: (enabled: boolean) => void
}

export const LogRocketContext = React.createContext<LogRocketContextValue>({
  identified: false,
  identifyViewer: (viewer: Viewer) => {},
  initialized: false,
  setEnabled: (enabled: boolean) => {},
})

export const LogRocketProvider: React.FunctionComponent<
  React.PropsWithChildren<unknown>
> = ({children}) => {
  const [identified, setIdentified] = React.useState<Viewer | boolean>(false)
  const [initialized, setInitialized] = React.useState(false)
  const [enabled, setEnabled] = React.useState(false)
  const {viewer} = useViewer()
  const isPro = viewer?.is_pro === true

  React.useEffect(() => {
    if (isPro) {
      setEnabled(true)
    }
  }, [isPro])

  const starting = React.useRef(false)
  const initialize = React.useCallback(async () => {
    if (!enabled || starting.current || !allowsThirdPartyScripts()) return
    starting.current = true
    try {
      LogRocket = (await import('logrocket')).default
      console.debug(`initializing log rocket`)
      LogRocket.init('9oatww/egghead-next')
      setInitialized(true)
    } catch {
      starting.current = false
    }
  }, [enabled])

  const identifyViewer = React.useCallback(
    (viewer: Viewer) => {
      if (!viewer) return

      if (!initialized) {
        initialize()
      }
      if (enabled && initialized) {
        const {contact_id, ...rest} = viewer
        logRocketIdentify(contact_id, {
          ...rest,
        })
        setIdentified(viewer)
      }
    },
    [enabled, initialized, initialize],
  )

  React.useEffect(() => {
    identifyViewer(viewer)
  }, [identified, initialized, viewer])

  React.useEffect(() => {
    if (!initialized) {
      initialize()
    }
  }, [initialized, initialize])

  return (
    <LogRocketContext.Provider
      value={{
        identified,
        identifyViewer,
        initialized,
        setEnabled,
      }}
    >
      {children}
    </LogRocketContext.Provider>
  )
}

export default function useLogRocket({viewer}: {viewer: any}) {
  const logRocketContext = React.useContext(LogRocketContext)

  if (viewer) {
    logRocketContext.identifyViewer(viewer)
  }

  return logRocketContext
}
