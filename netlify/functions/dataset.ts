import { getDeployStore, getStore } from '@netlify/blobs'
import { createCatalogClient } from '../../server/catalog.ts'
import { handleDatasetRequest, type DatasetStore } from '../../server/dataset.ts'

const storeName = 'gemini-finder-public'
const key = 'dataset-v1.json'

type DeployContext = { deploy: { context: string; published: boolean } }

function datasetStore(context: DeployContext): DatasetStore {
  const production = context.deploy.context === 'production' && context.deploy.published
  const store = production
    ? getStore(storeName, { consistency: 'strong' })
    : getDeployStore(storeName, { consistency: 'strong' })
  return {
    async read() {
      const result = await store.getWithMetadata(key, { type: 'json', consistency: 'strong' })
      if (!result) return null
      if (!result.etag) throw new Error('Missing dataset ETag')
      return { data: result.data, etag: result.etag }
    },
    async write(dataset, etag) {
      const result = await store.setJSON(key, dataset, etag === null ? { onlyIfNew: true } : { onlyIfMatch: etag })
      return result.modified
    },
  }
}

const getCatalog = createCatalogClient({ getApiKey: () => process.env.GEMINIFINDER_API_KEY })

export default (request: Request, context: DeployContext) =>
  handleDatasetRequest(request, () => datasetStore(context), process.env.GEMINIFINDER_PUBLISH_TOKEN, getCatalog)

export const config = {
  path: ['/models.json', '/models.md', '/models.html', '/llms.txt', '/api/publish'],
}
