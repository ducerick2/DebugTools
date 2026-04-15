import { useState, useEffect, useRef } from 'react'
import './index.css'
import Sidebar from './components/Sidebar'
import DatasetDashboard from './components/DatasetDashboard'
import ConfigModal from './components/ConfigModal'
import Timeline from './components/Timeline'
import LogDebugDashboard from './components/LogDebugDashboard'
import LogDebugDetail from './components/LogDebugDetail'

const BACKEND_URL = window.location.protocol + "//" + window.location.hostname + ":8000"

function App() {
  const [activeTab, setActiveTab] = useState('debug')
  const [view, setView] = useState('dashboard') // 'dashboard' or 'detail'
  const [logView, setLogView] = useState('dashboard')
  const [datasets, setDatasets] = useState([])
  const [selectedDatasetId, setSelectedDatasetId] = useState(null)
  const [selectedLogDatasetId, setSelectedLogDatasetId] = useState(null)
  const [showConfigModal, setShowConfigModal] = useState(false)
  const [initialLoading, setInitialLoading] = useState(true)
  
  const activeStreams = useRef(new Map())

  // Fetch datasets from backend on mount
  useEffect(() => {
    fetch(`${BACKEND_URL}/datasets`)
      .then(res => res.json())
      .then(data => {
        const enriched = (data.datasets || []).map(ds => ({
           ...ds,
           nonce: Date.now()
        }))
        setDatasets(enriched)
        setInitialLoading(false)
      })
      .catch(err => {
        console.error("Failed to fetch datasets", err)
        setInitialLoading(false)
      })
  }, [])

  // Monitor processing datasets and reconnect streams if needed
  useEffect(() => {
    if (initialLoading) return;
    datasets.forEach(ds => {
      if (ds.status === 'processing' && !activeStreams.current.has(ds.id)) {
        connectStream(ds.id)
      }
    })
  }, [datasets.length, initialLoading])

  const connectStream = (requestId) => {
    if (activeStreams.current.has(requestId)) return

    const eventSource = new EventSource(`${BACKEND_URL}/stream/${requestId}`)
    activeStreams.current.set(requestId, eventSource)

    eventSource.onmessage = (event) => {
      const data = JSON.parse(event.data)
      
      setDatasets(prev => prev.map(ds => {
        if (ds.id !== requestId) return ds

        const updatedDs = { ...ds }
        
        if (data.type === 'status') {
          updatedDs.globalStatus = data.status
        } else if (data.type === 'acc_update') {
          updatedDs.accuracyStats = data.stats
        } else if (data.type === 'init_info') {
          // Flatten batches for frontend
          let filesList = []
          if (data.batches) {
            data.batches.forEach(batch => {
              batch.files.forEach(f => {
                filesList.push({
                  id: `${batch.sub_request_id}_${f.index}`,
                  batch_name: batch.batch_name,
                  sub_request_id: batch.sub_request_id,
                  name: f.name,
                  index: f.index,
                  totalPages: f.total_pages || 1
                })
              })
            })
          }
          updatedDs.expectedFiles = filesList
          updatedDs.expectedSteps = data.steps || []
          updatedDs.sysRequestId = data.request_id || requestId
          updatedDs.stepsMap = updatedDs.stepsMap || {}
        } else if (data.type === 'step_done') {
          const subReqId = data.request_id || requestId
          const key = `[${subReqId}] ${data.original_module_name || data.module_name}`
          
          updatedDs.stepsMap = {
            ...(updatedDs.stepsMap || {}),
            [key]: {
              ...(updatedDs.stepsMap?.[key] || {}), // Preserve existing marks if any
              originalModuleName: data.original_module_name || data.module_name,
              status: data.error_code === 0 ? 'finished' : 'error',
              requestId: subReqId,
              fileName: data.file_name || 'Document',
              errorMessage: data.error_message,
              duration: data.duration
            }
          }
        } else if (data.type === 'finished') {
          updatedDs.status = 'complete'
          updatedDs.globalStatus = `Pipeline Finished completely in ${data.time?.toFixed(2)}s`
          eventSource.close()
          activeStreams.current.delete(requestId)
        } else if (data.type === 'error') {
          updatedDs.status = 'error'
          updatedDs.globalStatus = data.error || 'Pipeline failed'
          updatedDs.error = data.error
          eventSource.close()
          activeStreams.current.delete(requestId)
        }

        return updatedDs
      }))
    }

    eventSource.onerror = () => {
      console.error(`Stream ${requestId} failed`)
      eventSource.close()
      activeStreams.current.delete(requestId)
    }
  }

  const handleRunStart = (requestId, name, config) => {
    const newDataset = {
      id: requestId,
      name: name,
      status: 'processing',
      config: config,
      isSubRun: config?.isSubRun || false,
      createdAt: new Date().toISOString(),
      stepsMap: {},
      expectedFiles: [],
      expectedSteps: [],
      globalStatus: 'Initializing...',
      error: null,
      nonce: Date.now()
    }
    setDatasets(prev => [newDataset, ...prev])
    connectStream(requestId)
  }

  const handleDeleteDataset = async (requestId) => {
    try {
      if (activeStreams.current.has(requestId)) {
        activeStreams.current.get(requestId).close();
        activeStreams.current.delete(requestId);
      }
      await fetch(`${BACKEND_URL}/datasets/${requestId}`, { 
        method: 'DELETE',
        priority: 'high'
      });
      setDatasets(prev => prev.filter(ds => ds.id !== requestId));
      if (selectedDatasetId === requestId) handleBackToDashboard();
    } catch (err) {
      console.error("Failed to delete dataset", err);
    }
  };

  const handleMarkStep = async (datasetId, subRequestId, stepName, isFailed) => {
    try {
      // 1. Update local state immediately for responsiveness
      setDatasets(prev => prev.map(ds => {
        if (ds.id !== datasetId) return ds;
        const key = `[${subRequestId}] ${stepName}`;
        const updatedStepsMap = { ...ds.stepsMap };
        updatedStepsMap[key] = {
           ...(updatedStepsMap[key] || { status: 'process', duration: null }),
           isMarkedFailed: isFailed
        };
        return { ...ds, stepsMap: updatedStepsMap };
      }));

      // 2. Persist to backend
      await fetch(`${BACKEND_URL}/mark_step`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sub_request_id: subRequestId, step_name: stepName, is_failed: isFailed }),
        priority: 'high'
      });
    } catch (err) {
      console.error("Failed to mark step", err);
    }
  };

  const handleDatasetClick = (dataset) => {
    setSelectedDatasetId(dataset.id)
    setView('detail')
  }

  const handleBackToDashboard = () => {
    setView('dashboard')
    setSelectedDatasetId(null)
  }

  const handleLogDatasetClick = (dataset) => {
    setSelectedLogDatasetId(dataset.id)
    setLogView('detail')
  }

  const handleBackToLogDashboard = () => {
    setLogView('dashboard')
    setSelectedLogDatasetId(null)
  }

  // Helper: reset dataset state in-place and reconnect stream
  const resetAndRerun = async (datasetId, filePath = '') => {
    // 1. Close existing stream
    if (activeStreams.current.has(datasetId)) {
      activeStreams.current.get(datasetId).close();
      activeStreams.current.delete(datasetId);
    }

    // 2. IMPORTANT: Reset local dataset state FIRST
    // This triggers AbortController cleanups in UI components (StepCard, Timeline)
    // killing all background fetches BEFORE we start the rerun call.
    setDatasets(prev => {
      // Remove child sub-run datasets tied to this parent
      const filtered = prev.filter(ds => ds.parentRequestId !== datasetId);
      // Reset the parent dataset
      return filtered.map(ds => {
        if (ds.id !== datasetId) return ds;
        return {
          ...ds,
          status: 'processing',
          nonce: Date.now(),
          stepsMap: {},
          expectedFiles: [],
          expectedSteps: [],
          globalStatus: 'Re-running...',
          error: null,
          accuracyStats: {}
        };
      });
    });

    // 3. Call backend /rerun with HIGH priority
    try {
        const res = await fetch(`${BACKEND_URL}/rerun`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ request_id: datasetId, file_path: filePath }),
          priority: 'high'
        });
        if (!res.ok) throw new Error('Rerun failed');
        
        // 4. Reconnect SSE stream
        connectStream(datasetId);
    } catch (err) {
        console.error('Rerun failed:', err);
        setDatasets(prev => prev.map(ds => (ds.id === datasetId ? { ...ds, status: 'error', error: err.message } : ds)));
    }
  };

  // Re-run a single file from a completed/failed dataset
  const handleRerunFile = async (dataset, fileObj) => {
    const config = dataset.config;
    if (!config) return;
    
    // Build file path for single file
    let singleFilePath = '';
    const originalPath = config.file_path;
    if (fileObj.batch_name) {
      const lastSlash = originalPath.lastIndexOf('/');
      const baseName = originalPath.substring(lastSlash + 1);
      if (baseName === fileObj.batch_name) {
        // Original was already this exact file
        singleFilePath = originalPath;
      } else if (baseName.includes('.')) {
        // Original was a different file, use same parent dir
        singleFilePath = originalPath.substring(0, lastSlash + 1) + fileObj.batch_name;
      } else {
        // Original was a directory
        const dir = originalPath.endsWith('/') ? originalPath : originalPath + '/';
        singleFilePath = dir + fileObj.batch_name;
      }
    } else {
      singleFilePath = originalPath;
    }

    try {
      await resetAndRerun(dataset.id, singleFilePath);
    } catch (err) {
      console.error('Rerun file failed:', err);
    }
  };

  // Re-run all files from a completed/failed dataset (use original file_path)
  const handleRerunAll = async (dataset) => {
    try {
      await resetAndRerun(dataset.id);
    } catch (err) {
      console.error('Rerun all failed:', err);
    }
  };

  // Run a method on specific pages (from FILES SPLIT doc_type groups)
  const handleRunPages = async (name, method, subRequestId, pageIndices, parentRequestId, docTypeGroup) => {
    // NOTE: We NO LONGER update the parent nonce here.
    // This allows thumbnails to be served from browser cache during sub-runs,
    // providing instant UI feedback without re-downloading dozens of images.

    try {
      const res = await fetch(`${BACKEND_URL}/run_pages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          method,
          sub_request_id: subRequestId,
          page_indices: pageIndices,
          parent_request_id: parentRequestId || '',
          doc_type_group: docTypeGroup || ''
        }),
        priority: 'high'
      });
      if (!res.ok) throw new Error('Run pages failed');
      
      const data = await res.json();
      handleRunStart(data.request_id, name, { method, isSubRun: true });
      return data.request_id;
    } catch (err) {
      console.error('Run pages failed:', err);
      return null;
    }
  };

  const activeDataset = datasets.find(ds => ds.id === selectedDatasetId)
  const activeLogDataset = datasets.find(ds => ds.id === selectedLogDatasetId)

  if (initialLoading) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)', color: '#fff' }}>
        <div className="spinner" style={{ width: '40px', height: '40px' }}></div>
        <span style={{ marginLeft: '1rem' }}>Loading Debug Center...</span>
      </div>
    )
  }

  return (
    <div className="app-container">
      <Sidebar activeTab={activeTab} onTabChange={setActiveTab} />
      
      <main className="main-content">
        {activeTab === 'debug' ? (
          view === 'dashboard' ? (
            <DatasetDashboard 
              datasets={datasets.filter(ds => !ds.isSubRun)} 
              onCreateClick={() => setShowConfigModal(true)}
              onDatasetClick={handleDatasetClick}
              onDelete={handleDeleteDataset}
            />
          ) : (
            <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
               <Timeline 
                  dataset={activeDataset}
                  onBack={handleBackToDashboard}
                  onMarkStep={(subReqId, stepName, val) => handleMarkStep(activeDataset.id, subReqId, stepName, val)}
                  onRerunFile={handleRerunFile}
                  onRerunAll={handleRerunAll}
                  onRunPages={handleRunPages}
                  allDatasets={datasets}
                  cacheNonce={activeDataset?.nonce}
               />
            </div>
          )
        ) : activeTab === 'log-debug' ? (
          logView === 'dashboard' ? (
            <LogDebugDashboard 
              datasets={datasets}
              onDatasetClick={handleLogDatasetClick}
            />
          ) : (
            <LogDebugDetail 
              dataset={activeLogDataset}
              onBack={handleBackToLogDashboard}
            />
          )
        ) : (
          <div style={{ padding: '2rem', color: 'var(--text-secondary)' }}>Settings coming soon...</div>
        )}
      </main>

      {showConfigModal && (
        <ConfigModal 
          onClose={() => setShowConfigModal(false)}
          onRunStart={handleRunStart}
        />
      )}
    </div>
  )
}

export default App
