import api from './axios';

export const transactionsApi = {
  getOptions: (department) => api.get('/masters/lookups', { params: department ? { department } : undefined }),
  getOne: (id) => api.get(`/transactions/${id}`),
	getActivities: (id, params) => api.get(`/transactions/${id}/activity`, { params }),
  getAll: (params) => api.get('/transactions', { params }),
  exportAll: (params) => api.get('/transactions/export', { params, responseType: 'blob' }),
  getCommissionEntries: (params) => api.get('/transactions/commission-entries', { params }),
  exportCommissionEntries: (params) => api.get('/transactions/commission-entries/export', { params, responseType: 'blob' }),
  updateCommissionWorkflow: (id, data) => api.put(`/transactions/${id}/commission-workflow`, data),
  correctPolicyAndCommission: (id, data) => api.put(`/transactions/${id}/correct-policy-commission`, data),
  // Needs its own content type (the JSON default would drop the file) and a longer timeout (the AI is slow).
  extractPolicy: ({ department, kind, file }) => {
    const body = new FormData();
    body.append('department', department);
    body.append('kind', kind);
    body.append('policy', file);
    return api.post('/transactions/extract-policy', body, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 90 * 1000,
    });
  },
  drafts: () => api.get('/transactions/drafts'),
  createDraft: (data) => api.post('/transactions/drafts', data),
  updateDraft: (id, data) => api.put(`/transactions/drafts/${id}`, data),
  deleteDraft: (id) => api.delete(`/transactions/drafts/${id}`),
  create: (data) => api.post('/transactions', data),
  update: (id, data) => api.put(`/transactions/${id}`, data),
  delete: (id) => api.delete(`/transactions/${id}`),
};
