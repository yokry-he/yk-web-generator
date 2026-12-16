// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { workspaceContextKey, type WorkspaceContext } from '../../workspace/workspaceContext'
import type { SiteProject, SiteProjectPage } from '../api/types'
import SiteProjects from './SiteProjects.vue'

const { list } = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('../api/client', () => ({createBuilderApiClient: () => ({listSiteProjects:list})}))

function site(id: string, name: string): SiteProject {
  return {documentId:id,projectId:'project-'+id,name,pageCount:8,latestVersion:1,updatedAt:'2026-01-01T00:00:00Z'}
}
function render() {
  const platformSession = ref({user:{id:'owner'},permissions:[{code:'builder.read'}]})
  const context = {
    platformSession, t:(key:string) => key, formatRecordDate:(value:string) => value,
    router:{resolve:({params}:{params:{documentId:string}})=>({href:'/builder/'+params.documentId}),push:vi.fn()},
  }
  const wrapper = mount(SiteProjects,{global:{provide:{[workspaceContextKey as symbol]:context as unknown as WorkspaceContext}}})
  return {wrapper,platformSession}
}
it('opens the saved document and appends subsequent pages without duplicating rows',async()=>{
  const first=site('doc_a','My portfolio'), second=site('doc_b','My journal')
  list.mockReset().mockResolvedValueOnce({projects:[first],nextCursor:'page2'})
    .mockResolvedValueOnce({projects:[first,second]})
  const {wrapper}=render()
  await flushPromises()
  expect(wrapper.get('a').attributes('href')).toBe('/builder/doc_a')
  await wrapper.findAll('button').find(button=>button.text()==='studio.more')!.trigger('click')
  await flushPromises()
  expect(list).toHaveBeenLastCalledWith({limit:24,cursor:'page2'})
  expect(wrapper.findAll('.studio-project-row')).toHaveLength(2)
  expect(wrapper.text()).toContain('v1')
  wrapper.unmount()
})
it('ignores a delayed response from the previous signed-in account',async()=>{
  let finish!: (page:SiteProjectPage)=>void
  list.mockReset().mockImplementationOnce(()=>new Promise<SiteProjectPage>(resolve=>{finish=resolve}))
    .mockResolvedValueOnce({projects:[site('doc_new','New project')]})
  const {wrapper,platformSession}=render()
  platformSession.value={user:{id:'another-owner'},permissions:[{code:'builder.read'}]}
  await flushPromises()
  finish({projects:[site('doc_old','Old project')]})
  await flushPromises()
  expect(wrapper.text()).toContain('New project')
  expect(wrapper.text()).not.toContain('Old project')
  wrapper.unmount()
})

it('filters loaded names and templates without fetching, then searches appended pages', async () => {
  const first = { ...site('a', '作品集'), templateName: 'Folio' }
  list.mockReset().mockResolvedValueOnce({ projects: [first, site('b', '手记')], nextCursor: 'next' })
    .mockResolvedValueOnce({ projects: [first, site('c', 'New Journal')] })
  const { wrapper } = render()
  await flushPromises()
  const input = wrapper.get('input')
  expect(wrapper.text()).toContain('studio.projectSearch.loadedSites')
  await input.setValue('  fOL  ')
  expect(wrapper.findAll('article h3').map(row => row.text())).toEqual(['作品集'])
  await input.setValue('journal')
  expect(wrapper.findAll('article')).toHaveLength(0)
  expect(wrapper.text()).toContain('studio.projectSearch.noMatches')
  expect(wrapper.text()).not.toContain('studio.noSites')
  expect(list).toHaveBeenCalledTimes(1)
  await wrapper.findAll('button').find(button => button.text() === 'studio.more')!.trigger('click')
  await flushPromises()
  expect(list.mock.calls).toEqual([[{ limit: 24, cursor: undefined }], [{ limit: 24, cursor: 'next' }]])
  expect(wrapper.get('a').attributes('href')).toBe('/builder/c')
  expect(wrapper.text()).not.toContain('studio.projectSearch.loadedSites')
  await input.setValue('  ')
  expect(wrapper.findAll('article h3').map(row => row.text())).toEqual(['作品集', '手记', 'New Journal'])
  wrapper.unmount()
})

it('does not call an empty intermediate page an empty library and retries the failed cursor', async () => {
  list.mockReset().mockResolvedValueOnce({ projects: [], nextCursor: 'next' })
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ projects: [] })
  const { wrapper } = render()
  await flushPromises()
  expect(wrapper.text()).not.toContain('studio.noSites')
  await wrapper.get('input').setValue('missing')
  await wrapper.findAll('button').find(button => button.text() === 'studio.more')!.trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('studio.projectsError')
  expect(wrapper.text()).not.toContain('studio.projectSearch.noMatches')
  expect(wrapper.text()).not.toContain('studio.noSites')
  await wrapper.get('[role="alert"] button').trigger('click')
  await flushPromises()
  expect(list).toHaveBeenLastCalledWith({ limit: 24, cursor: 'next' })
  expect(wrapper.text()).toContain('studio.noSites')
  expect(wrapper.text()).not.toContain('studio.projectSearch.noMatches')
  wrapper.unmount()
})
