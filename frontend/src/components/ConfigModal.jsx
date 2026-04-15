import { useState, useEffect } from 'react'

const BACKEND_URL = 'http://localhost:8000'

export default function ConfigModal({ onClose, onRunStart }) {
  const [methods, setMethods] = useState([])
  const [datasetName, setDatasetName] = useState('')
  const [selectedMethod, setSelectedMethod] = useState('')
  const [filePath, setFilePath] = useState('')
  const [labelPath, setLabelPath] = useState('')
  const [configPath, setConfigPath] = useState('/data/ducbm3/Service/llm-demo-service/configs/temp_config.sh')
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    fetch(`${BACKEND_URL}/methods`)
      .then(res => res.json())
      .then(data => {
        setMethods(data.methods)
        if (data.methods.length > 0) setSelectedMethod(data.methods[0])
      })
      .catch(err => console.error(err))
    
    // Auto-generate a name if empty
    setDatasetName(`Dataset_${new Date().getTime().toString().slice(-4)}`)
  }, [])

  const handleFileUpload = async (e) => {
    const file = e.target.files[0]
    if (!file) return

    setUploading(true)
    const formData = new FormData()
    formData.append('file', file)

    try {
      const res = await fetch(`${BACKEND_URL}/upload`, {
        method: 'POST',
        body: formData,
      })
      const data = await res.json()
      setFilePath(data.path)
    } catch (err) {
      console.error('Upload error', err)
    } finally {
      setUploading(false)
    }
  }

  const handleRun = async () => {
    if (!filePath || !selectedMethod || !datasetName) return
    setLoading(true)
    try {
      const res = await fetch(`${BACKEND_URL}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: datasetName,
          method: selectedMethod,
          file_path: filePath,
          config_path: configPath,
          label_path: labelPath
        }),
      })
      const data = await res.json()
      // Pass both requestId and the custom name
      onRunStart(data.request_id, datasetName, { method: selectedMethod, file_path: filePath });
      onClose();
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content glass-panel" onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
          <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--accent-color)' }}>Create Debug Dataset</h2>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.2rem' }}>✕</button>
        </div>

        <div className="form-group">
          <label>Dataset Name</label>
          <input 
            type="text" 
            placeholder="e.g. ClaimForm Test Batch" 
            value={datasetName}
            onChange={(e) => setDatasetName(e.target.value)}
            style={{ border: '1px solid var(--accent-color)' }}
          />
        </div>

        <div className="form-group">
          <label>Method Selection</label>
          <select 
            value={selectedMethod} 
            onChange={(e) => setSelectedMethod(e.target.value)}
          >
            {methods.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>

        <div className="form-group">
          <label>Import Dataset</label>
          <div style={{display: 'flex', gap: '0.5rem', marginBottom: '0.5rem'}}>
            <input 
              type="file" 
              id="file-upload" 
              style={{display: 'none'}} 
              onChange={handleFileUpload}
            />
            <button 
              type="button" 
              className="btn" 
              style={{background: 'rgba(255,255,255,0.1)', padding: '0.5rem', fontSize: '0.8rem'}}
              onClick={() => document.getElementById('file-upload').click()}
              disabled={uploading}
            >
              {uploading ? 'Uploading...' : 'Upload Local File'}
            </button>
          </div>
          <input 
            type="text" 
            placeholder="Absolute server path" 
            value={filePath}
            onChange={(e) => setFilePath(e.target.value)}
          />
        </div>

        <div className="form-group">
          <label>Ground Truth (label json)</label>
          <input 
            type="text" 
            placeholder="Path to result.json label file" 
            value={labelPath}
            onChange={(e) => setLabelPath(e.target.value)}
          />
        </div>

        <div className="form-group">
          <label>Environment Config (bash script)</label>
          <input 
            type="text" 
            placeholder="Path to config.sh" 
            value={configPath}
            onChange={(e) => setConfigPath(e.target.value)}
          />
        </div>

        <div style={{marginTop: '2rem'}}>
          <button 
            className="btn" 
            onClick={handleRun}
            disabled={loading || !filePath || !selectedMethod || !datasetName}
          >
            {loading ? 'Starting...' : '🚀 Run Debug Pipeline'}
          </button>
        </div>
      </div>
    </div>
  )
}
