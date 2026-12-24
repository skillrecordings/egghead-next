import {typsenseAdapterConfig} from '@/utils/typesense'
import React from 'react'
import {typesenseAdapter} from '@/pages/q/[[...all]]'
import {twMerge} from 'tailwind-merge'
import {useInstantSearch} from 'react-instantsearch'

import {presetForSort} from '@/lib/search-url-state'

const applyPreset = (preset: string) => {
  typesenseAdapter.updateConfiguration({
    ...typsenseAdapterConfig,
    additionalSearchParameters: {
      ...typsenseAdapterConfig.additionalSearchParameters,
      preset,
    },
  })
}

const PresetOptions = ({
  classNames,
  navigation,
  onPresetChange,
}: {
  onPresetChange?: (preset: string) => void
  classNames?: string
  navigation?: {sortBy?: string}
}) => {
  const {refresh} = useInstantSearch()
  const [value, setValue] = React.useState('created_at')
  const active = React.useRef('created_at')
  const select = React.useCallback((preset: string) => {
    if (active.current === preset) return
    active.current = preset
    setValue(preset)
    applyPreset(preset)
  }, [])
  React.useEffect(() => {
    // Applying the address already schedules a search; don't refresh twice.
    if (navigation?.sortBy) select(navigation.sortBy)
  }, [navigation, select])
  React.useEffect(
    () => () => {
      if (active.current !== 'created_at') {
        active.current = 'created_at'
        applyPreset('created_at')
      }
    },
    [],
  )

  return (
    <select
      className={twMerge(
        'border-0 flex items-center flex-shrink-0 space-x-2 flex-nowrap dark:bg-gray-900 bg-white h-full',
        classNames,
      )}
      value={value}
      onChange={(e) => {
        const preset = presetForSort(e.target.value)
        select(preset)
        onPresetChange?.(preset)
        refresh()
      }}
    >
      <option
        className="border-opacity-0 dark:border-gray-800 border-gray-100"
        value="popular"
      >
        Most Popular
      </option>
      <option
        className="border-opacity-0 dark:border-gray-800 border-gray-100"
        value="rating"
      >
        Highest Rated
      </option>
      <option
        className="border-opacity-0 dark:border-gray-800 border-gray-100"
        value="created_at"
      >
        Recently Added
      </option>
      <option
        className="border-opacity-0 dark:border-gray-800 border-gray-100"
        value="most_watched"
      >
        Most Watched
      </option>
    </select>
  )
}

export default PresetOptions
