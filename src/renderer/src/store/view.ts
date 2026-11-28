import type { SliceCreator, ViewSlice } from './types'

export const viewSlice: SliceCreator<ViewSlice> = (set) => ({
  setView(view) {
    set({ view })
  }
})
