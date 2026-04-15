import { useState, useEffect } from 'react'
import StepCard from './StepCard'

const BACKEND_URL = 'http://localhost:8000'

// Color map for doc types
const DOC_TYPE_COLORS = {
  'ClaimForm': '#38bdf8', 'TTTaiNan': '#f472b6', 'GiayRaVien': '#a78bfa',
  'ChungNhanPhauThuat': '#fb923c', 'MP': '#4ade80', 'KQXetNghiem': '#22d3ee',
  'VATLLM': '#facc15', 'VAT': '#facc15', 'BANGKE_CPKB': '#f87171', 'BANGKE_CPKB_TYPE2': '#e879f9',
  'ChanDoanHinhAnh': '#2dd4bf', 'BHYT': '#60a5fa', 'BaoCaoYTe': '#a3e635',
  'TomTatBenhAn': '#c084fc', 'Other': '#94a3b8', 'BanTuongTrinhTaiNan': '#f472b6'
}

export default function Timeline({ 
  dataset, 
  onBack, 
  onMarkStep, 
  onRerunFile, 
  onRerunAll, 
  onRunPages, 
  allDatasets = [], 
  cacheNonce 
}) {
  const [selectedDetail, setSelectedDetail] = useState(null)
  
  // 1. Core status identifiers
  const isSplitICD = dataset?.config?.method === 'SplitICD'
  const isComplete = dataset?.status === 'complete'

  // 2. Clear local derived states when dataset changes
  useEffect(() => {
    setSplitData({});
    setSelectedDetail(null);
    setSelectedFileObj(null);
    setActiveSubRunId(null);
    setLocalPageIdx(0);
  }, [dataset?.id]);

  // 3. Clear splitData ONLY when a full Rerun starts (status changes from complete)
  // This ensures FILES SPLIT disappears on RunAgain but stays on Sub-runs
  useEffect(() => {
    if (!isComplete && dataset?.id) {
       setSplitData({});
    }
  }, [isComplete, dataset?.id]);
  
  // Use data from props (App.jsx state)
  const { 
    stepsMap = {}, 
    expectedFiles = [], 
    expectedSteps = [], 
    globalStatus = 'Initializing...', 
    error = null, 
    name: datasetName 
  } = dataset || {}

  const [viewMode, setViewMode] = useState('list') // 'list' or 'detail'
  const [selectedFileObj, setSelectedFileObj] = useState(null)
  const [localPageIdx, setLocalPageIdx] = useState(0)
  const [splitData, setSplitData] = useState({}) // { fileId: { fileName, groups: { docType: [pageIndices] } } }
  const [expandedDocTypes, setExpandedDocTypes] = useState({}) // track collapsed doc_type groups
  const [collapsedSplitFiles, setCollapsedSplitFiles] = useState({}) // track collapsed file sections
  const [methods, setMethods] = useState([]) // available methods
  const [groupMethods, setGroupMethods] = useState({}) // { groupKey: selectedMethod }
  const [splitRuns, setSplitRuns] = useState({}) // { groupKey: { requestId, status } }
  const [runningGroups, setRunningGroups] = useState({}) // { groupKey: true } loading state
  const [activeSubRunId, setActiveSubRunId] = useState(null) // sub-run viewed inline

  // Fetch available methods
  useEffect(() => {
    fetch(`${BACKEND_URL}/methods`)
      .then(res => res.json())
      .then(data => setMethods(data.methods || []))
      .catch(() => {});
  }, []);

  // Handle running a method on a doc_type group
  const handleGroupRun = async (groupKey, subReqId, docType, pages) => {
    const method = groupMethods[groupKey];
    if (!method || !onRunPages) return;
    
    setRunningGroups(prev => ({...prev, [groupKey]: true}));
    const pageIndices = pages.map(p => p.pageIndex);
    const name = `[${docType}] ${method} (${pages.length}p)`;
    
    const requestId = await onRunPages(name, method, subReqId, pageIndices, dataset?.id, groupKey);
    if (requestId) {
      setSplitRuns(prev => ({...prev, [groupKey]: { requestId, method }}));
    }
    setRunningGroups(prev => ({...prev, [groupKey]: false}));
  };


  // Sync splitRuns with persisted sub-runs (full sync, not one-way merge)
  useEffect(() => {
    if (!dataset?.id || !allDatasets) return;
    // Build map of child sub-runs that still exist in allDatasets
    const persisted = {};
    for (const ds of allDatasets) {
      if (ds.isSubRun && ds.parentRequestId === dataset.id && ds.docTypeGroup) {
        persisted[ds.docTypeGroup] = { requestId: ds.id, method: ds.config?.method };
      }
    }
    setSplitRuns(prev => {
      const next = { ...persisted };
      // Keep locally-added entries (from handleGroupRun this session) only if their dataset still exists
      for (const [key, val] of Object.entries(prev)) {
        if (!next[key] && allDatasets.some(ds => ds.id === val.requestId)) {
          next[key] = val;
        }
      }
      return next;
    });
  }, [dataset?.id, allDatasets]);

  useEffect(() => {
    if (!isSplitICD || !isComplete || expectedFiles.length === 0) return;
    if (Object.keys(splitData).length > 0) return; // already fetched

    const controller = new AbortController();
    const fetchSplitData = async () => {
      const result = {};
      for (const fileObj of expectedFiles) {
        if (controller.signal.aborted) return;

        const subReqId = fileObj.sub_request_id;
        try {
          const res = await fetch(`${BACKEND_URL}/logs/${subReqId}/ClassifyPage/output/result.json`, { signal: controller.signal });
          if (!res.ok) continue;
          const json = await res.json();
          
          // Group pages by doc_type
          const groups = {};
          for (const [pageKey, pageData] of Object.entries(json)) {
            const pageIndex = parseInt(pageKey.replace('page_', ''));
            const docType = pageData?.doc_type?.label || 'Unknown';
            const score = pageData?.doc_type?.score || 0;
            if (!groups[docType]) groups[docType] = [];
            groups[docType].push({ pageIndex, score, pageKey });
          }
          // Sort pages within each group
          for (const docType of Object.keys(groups)) {
            groups[docType].sort((a, b) => a.pageIndex - b.pageIndex);
          }
          result[fileObj.id] = { fileName: fileObj.name, subReqId, groups };
        } catch (e) {
          if (e.name !== 'AbortError') {
            console.warn(`Failed to fetch split data for ${fileObj.name}`, e);
          }
        }
      }
      setSplitData(result);
    };
    fetchSplitData();
    return () => controller.abort();
  }, [isSplitICD, isComplete, expectedFiles.length, cacheNonce]);

  // Auto-sync: when viewing a sub-run in detail and its data streams in, update the view
  useEffect(() => {
    if (!activeSubRunId || viewMode !== 'detail') return;
    const subDs = allDatasets.find(ds => ds.id === activeSubRunId);
    if (!subDs) return;
    // If we have a placeholder file and real files arrived, switch to real file
    if (selectedFileObj?.id === '__loading__' && subDs.expectedFiles?.length > 0) {
      setSelectedFileObj(subDs.expectedFiles[0]);
      setLocalPageIdx(0);
      if (subDs.expectedSteps?.length > 0) {
        setSelectedDetail({ stepName: subDs.expectedSteps[0], requestId: subDs.expectedFiles[0].sub_request_id });
      }
    }
  }, [activeSubRunId, viewMode, allDatasets, selectedFileObj?.id]);

  // Navigation handlers
  const handleNavigate = (direction) => {
    const navDataset = activeSubRunId ? allDatasets.find(ds => ds.id === activeSubRunId) : dataset;
    const navFiles = navDataset?.expectedFiles || [];
    if (!selectedFileObj || navFiles.length === 0) return
    const currentIndex = navFiles.findIndex(f => f.id === selectedFileObj.id)
    let nextIndex = currentIndex + direction
    
    if (nextIndex >= 0 && nextIndex < navFiles.length) {
      const nextFile = navFiles[nextIndex]
      setSelectedFileObj(nextFile)
      setLocalPageIdx(nextFile.index) // Sync page index with the next file
      // Keep selected detail step if it exists
      if (selectedDetail) {
        setSelectedDetail({
            stepName: selectedDetail.stepName,
            requestId: nextFile.sub_request_id
        })
      }
    }
  }

  // Top-level render block
  if (viewMode === 'detail' && selectedFileObj) {
      // Determine if we are viewing a sub-run or the main dataset
      const viewDataset = activeSubRunId ? allDatasets.find(ds => ds.id === activeSubRunId) : dataset;
      const viewStepsMap = viewDataset?.stepsMap || {};
      const viewExpectedSteps = viewDataset?.expectedSteps || [];
      const viewExpectedFiles = viewDataset?.expectedFiles || [];
      
      const currentIndex = viewExpectedFiles.findIndex(f => f.id === selectedFileObj.id)
      const canPrev = currentIndex > 0
      const canNext = currentIndex < viewExpectedFiles.length - 1

      return (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
              <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', 
                  marginBottom: '1rem', background: 'rgba(255,255,255,0.05)', 
                  padding: '0.5rem 1rem', borderRadius: '0.75rem', border: '1px solid rgba(255,255,255,0.1)'
              }}>
                  <button onClick={() => { if (activeSubRunId) { setActiveSubRunId(null); } setViewMode('list'); }} style={{
                      background: 'rgba(255,255,255,0.1)', border: 'none', color: 'var(--text-primary)', 
                      padding: '0.4rem 0.8rem', borderRadius: '0.5rem', cursor: 'pointer', 
                      fontWeight: 600, fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem'
                  }}>
                      <span style={{fontSize: '1.2rem'}}>←</span> {activeSubRunId ? 'Back to Split' : 'Back'}
                  </button>

                  <div style={{
                      flex: 1, textAlign: 'center', margin: '0 1rem', overflow: 'hidden', 
                      textOverflow: 'ellipsis', whiteSpace: 'nowrap'
                  }}>
                      <span style={{fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', textTransform: 'uppercase', letterSpacing: '1px'}}>Monitoring</span>
                      <h2 style={{fontSize: '0.95rem', fontWeight: 700, color: 'var(--accent-color)', margin: 0}}>
                          {selectedFileObj.name}
                      </h2>
                  </div>

                  <div style={{display: 'flex', gap: '0.5rem'}}>
                      <button 
                        disabled={!canPrev}
                        onClick={() => handleNavigate(-1)}
                        style={{
                          background: canPrev ? 'rgba(56, 189, 248, 0.15)' : 'rgba(255,255,255,0.05)', 
                          border: `1px solid ${canPrev ? 'rgba(56, 189, 248, 0.4)' : 'transparent'}`, 
                          color: canPrev ? '#fff' : '#666', 
                          padding: '0.4rem 0.8rem', borderRadius: '0.5rem', cursor: canPrev ? 'pointer' : 'default',
                          fontWeight: 600, fontSize: '0.85rem', transition: 'all 0.2s'
                        }}
                      >
                          Prev
                      </button>
                      <button 
                        disabled={!canNext}
                        onClick={() => handleNavigate(1)}
                        style={{
                          background: canNext ? 'rgba(56, 189, 248, 0.15)' : 'rgba(255,255,255,0.05)', 
                          border: `1px solid ${canNext ? 'rgba(56, 189, 248, 0.4)' : 'transparent'}`, 
                          color: canNext ? '#fff' : '#666', 
                          padding: '0.4rem 0.8rem', borderRadius: '0.5rem', cursor: canNext ? 'pointer' : 'default',
                          fontWeight: 600, fontSize: '0.85rem', transition: 'all 0.2s'
                        }}
                      >
                          Next
                      </button>
                  </div>
              </div>

              <div className="hide-scrollbar-container" style={{display: 'flex', flexDirection: 'column', gap: '1rem', overflowY: 'auto', paddingRight: '0.5rem', flexGrow: 1}}>
                  {/* Sub-run loading state */}
                  {activeSubRunId && viewExpectedSteps.length === 0 && (
                    <div style={{
                      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                      padding: '3rem 1rem', gap: '1rem', color: 'var(--text-secondary)'
                    }}>
                      <div className="spinner" style={{width: '32px', height: '32px'}}></div>
                      <span style={{fontSize: '0.9rem', fontWeight: 500}}>
                        {viewDataset?.globalStatus || 'Initializing pipeline...'}
                      </span>
                    </div>
                  )}
                  <div style={{display: 'flex', gap: '0.5rem', overflowX: 'auto', paddingBottom: '0.75rem', WebkitOverflowScrolling: 'touch', flexShrink: 0}} className="hide-scrollbar">
                      {viewExpectedSteps.map(stepName => {
                          const stepKey = `[${selectedFileObj.sub_request_id}] ${stepName}`
                          const stepData = viewStepsMap[stepKey] // Object access
                          const isSelected = selectedDetail?.stepName === stepName
                          const status = stepData ? stepData.status : 'process'
                          const duration = stepData?.duration
                          const isMarkedFailed = stepData?.isMarkedFailed || false

                          return (
                              <button
                                  key={stepName}
                                  onClick={() => {
                                      if (status === 'finished' || status === 'error') {
                                          if (isSelected) setSelectedDetail(null)
                                          else setSelectedDetail({stepName, requestId: selectedFileObj.sub_request_id})
                                      }
                                  }}
                                  style={{
                                      display: 'flex', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center',
                                      gap: '0.25rem', padding: '0.5rem 0.75rem',
                                      background: isSelected ? 'rgba(255,255,255,0.15)' : 'rgba(30,41,59,0.4)',
                                      border: `1px solid ${isMarkedFailed ? 'var(--error-color)' : (isSelected ? 'var(--accent-color)' : (status === 'finished' ? 'var(--success-color)' : status === 'error' ? 'var(--error-color)' : 'rgba(255,255,255,0.05)'))}`,
                                      borderRadius: '0.5rem', minWidth: '140px',
                                      cursor: (status === 'finished' || status === 'error') ? 'pointer' : 'default',
                                      opacity: status === 'process' ? 0.6 : 1, transition: 'all 0.2s', flexShrink: 0,
                                      position: 'relative'
                                  }}
                              >
                                  {/* Error Checkbox */}
                                  <input 
                                     type="checkbox"
                                     checked={isMarkedFailed}
                                     onChange={(e) => {
                                        e.stopPropagation();
                                        onMarkStep(selectedFileObj.sub_request_id, stepName, e.target.checked);
                                     }}
                                     title="Mark as Incorrect"
                                     style={{
                                        position: 'absolute',
                                        top: '6px',
                                        right: '6px',
                                        cursor: 'pointer',
                                        width: '14px',
                                        height: '14px',
                                        accentColor: 'var(--error-color)'
                                     }}
                                  />

                                  <span style={{fontSize: '0.8rem', fontWeight: 500, color: 'var(--text-primary)', whiteSpace: 'nowrap', paddingRight: '16px'}}>{stepName}</span>
                                  <div style={{
                                      display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center'
                                  }}>
                                      <span style={{
                                          fontSize: '0.7rem', fontWeight: 600,
                                          color: isMarkedFailed ? 'var(--error-color)' : (status === 'finished' ? 'var(--success-color)' : status === 'error' ? 'var(--error-color)' : 'var(--text-secondary)')
                                      }}>
                                          {isMarkedFailed ? 'FIX NEEDED' : (status === 'finished' ? 'Done' : status === 'error' ? 'Error' : 'Wait')}
                                      </span>
                                      {status === 'finished' && duration != null && (
                                          <span style={{ fontSize: '0.65rem', color: 'var(--text-secondary)', opacity: 0.8 }}>
                                              {Number(duration).toFixed(2)}s
                                          </span>
                                      )}
                                  </div>
                              </button>
                          )
                      })}
                  </div>

                  {selectedDetail && (
                      <div style={{marginTop: '0.5rem', border: '1px solid var(--accent-color)', borderRadius: '0.5rem', background: 'rgba(0,0,0,0.2)', flexShrink: 0}}>
                          {(() => {
                              const totalPages = selectedFileObj.totalPages || 1;
                              const isAccuracy = selectedDetail.stepName.includes('Accuracy');
                              return (
                                <div style={{padding: '0.75rem 1rem', background: 'rgba(255,255,255,0.05)', fontWeight: 600, display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.05)'}}>
                                    <span style={{fontSize: '0.9rem'}}>Details: <span style={{color: 'var(--accent-color)'}}>{selectedDetail.stepName}</span></span>
                                    
                                    {totalPages > 1 && !isAccuracy && (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', background: 'rgba(255,255,255,0.05)', padding: '0.25rem 0.5rem', borderRadius: '6px' }}>
                                            <button 
                                                disabled={localPageIdx === 0}
                                                onClick={(e) => { e.stopPropagation(); setLocalPageIdx(prev => Math.max(0, prev - 1)); }}
                                                style={{ background: 'transparent', border: 'none', color: localPageIdx === 0 ? '#555' : 'var(--accent-color)', cursor: localPageIdx === 0 ? 'default' : 'pointer', fontSize: '1.2rem', padding: '0 5px' }}
                                            >‹</button>
                                            <span style={{ fontSize: '0.75rem', color: '#fff', minWidth: '80px', textAlign: 'center' }}>
                                                Page {localPageIdx + 1} / {totalPages}
                                            </span>
                                            <button 
                                                disabled={localPageIdx === totalPages - 1}
                                                onClick={(e) => { e.stopPropagation(); setLocalPageIdx(prev => Math.min(totalPages - 1, prev + 1)); }}
                                                style={{ background: 'transparent', border: 'none', color: localPageIdx === totalPages - 1 ? '#555' : 'var(--accent-color)', cursor: localPageIdx === totalPages - 1 ? 'default' : 'pointer', fontSize: '1.2rem', padding: '0 5px' }}
                                            >›</button>
                                        </div>
                                    )}
                                </div>
                              );
                          })()}
                          <StepCard 
                              key={`${selectedDetail.requestId}_${selectedDetail.stepName}`}
                              totalPages={viewExpectedFiles.filter(f => f.sub_request_id === selectedFileObj.sub_request_id).length}
                              localPageIdx={localPageIdx}
                              step={{
                                  originalModuleName: selectedDetail.stepName,
                                  moduleName: selectedDetail.stepName,
                                  status: viewStepsMap[`[${selectedFileObj.sub_request_id}] ${selectedDetail.stepName}`]?.status || 'finished',
                                  errorMessage: viewStepsMap[`[${selectedFileObj.sub_request_id}] ${selectedDetail.stepName}`]?.errorMessage,
                                  requestId: selectedFileObj.sub_request_id,
                                  fileIndex: selectedFileObj.index
                              }} 
                              cacheNonce={cacheNonce}
                          />
                      </div>
                  )}
              </div>
          </div>
      )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}>
         <button onClick={onBack} style={{
              background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)',
              color: 'var(--text-secondary)', padding: '0.4rem 0.8rem', borderRadius: '8px',
              cursor: 'pointer', fontSize: '0.8rem', fontWeight: 600
         }}>
            ← Dashboard
         </button>
         <h2 style={{fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0}}>
            {datasetName || 'Execution Trace'}
         </h2>
         {onRerunAll && (dataset?.status === 'complete' || dataset?.status === 'error') && (
           <button
             onClick={() => onRerunAll(dataset)}
             title="Re-run all files"
             style={{
               background: 'linear-gradient(135deg, rgba(56,189,248,0.15), rgba(168,85,247,0.15))',
               border: '1px solid rgba(56,189,248,0.3)',
               color: 'var(--accent-color)',
               padding: '0.4rem 0.8rem',
               borderRadius: '8px',
               cursor: 'pointer',
               fontSize: '0.8rem',
               fontWeight: 600,
               display: 'flex',
               alignItems: 'center',
               gap: '0.4rem',
               transition: 'all 0.2s',
               whiteSpace: 'nowrap'
             }}
             onMouseEnter={(e) => { e.currentTarget.style.background = 'linear-gradient(135deg, rgba(56,189,248,0.3), rgba(168,85,247,0.3))'; e.currentTarget.style.transform = 'scale(1.02)'; }}
             onMouseLeave={(e) => { e.currentTarget.style.background = 'linear-gradient(135deg, rgba(56,189,248,0.15), rgba(168,85,247,0.15))'; e.currentTarget.style.transform = 'scale(1)'; }}
           >
             <span style={{fontSize: '1rem'}}>↻</span> Run Again All
           </button>
         )}
      </div>
      
      <div style={{color: error ? 'var(--error-color)' : 'var(--text-secondary)', marginBottom: '1rem', fontSize: '0.85rem', flexShrink: 0, paddingLeft: '0.5rem'}}>
          {error ? error : globalStatus}
      </div>

      <div style={{display: 'flex', flexDirection: 'column', gap: '1.5rem', overflowY: 'auto', paddingRight: '0.5rem', paddingBottom: '2rem'}}>
        
        {expectedSteps.length > 0 && (
            <div style={{display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
                <div style={{fontWeight: 600, fontSize: '0.9rem', color: 'var(--text-secondary)'}}>PIPELINE STEPS</div>
                <div style={{display: 'flex', gap: '0.5rem', overflowX: 'auto', paddingBottom: '0.75rem', flexShrink: 0}} className="hide-scrollbar">
                    {expectedSteps.map((step, idx) => (
                        <div key={idx} style={{
                            display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 1rem',
                            background: 'rgba(30,41,59,0.6)', borderRadius: '0.5rem', fontSize: '0.8rem', whiteSpace: 'nowrap',
                            border: '1px solid rgba(255,255,255,0.05)'
                        }}>
                            <span style={{color: 'var(--accent-color)', fontWeight: 600}}>{idx + 1}.</span> {step}
                        </div>
                    ))}
                </div>
            </div>
        )}

        <div style={{display: 'flex', flexDirection: 'column', gap: '0.5rem'}}>
            <div style={{fontWeight: 600, fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '0.5rem'}}>FILES PROCESSING</div>
            {expectedFiles.map(fileObj => {
                const stepStatuses = expectedSteps.map(s => stepsMap[`[${fileObj.sub_request_id}] ${s}`]?.status || 'process')
                const lastFinishedIdx = stepStatuses.lastIndexOf('finished')
                const hasError = stepStatuses.includes('error')
                
                let currentAction = 'Pending'
                let statusColor = 'var(--text-secondary)'
                
                if (hasError) {
                    currentAction = 'Failed'
                    statusColor = 'var(--error-color)'
                } else if (lastFinishedIdx === expectedSteps.length - 1) {
                    currentAction = 'Completed'
                    statusColor = 'var(--success-color)'
                } else if (lastFinishedIdx >= 0) {
                    currentAction = `Running: ${expectedSteps[lastFinishedIdx + 1] || 'Finalizing'}`
                    statusColor = 'var(--accent-color)'
                } else if (globalStatus.includes('Starting') || globalStatus.includes('Running')) {
                    currentAction = `Running: ${expectedSteps[0]}`
                    statusColor = 'var(--accent-color)'
                }

                return (
                    <div 
                        key={fileObj.id} 
                        onClick={() => {
                            setSelectedFileObj(fileObj)
                            setLocalPageIdx(fileObj.index) // Initialize with the file's index
                            if (expectedSteps.length > 0) {
                                setSelectedDetail({
                                    stepName: expectedSteps[0], 
                                    requestId: fileObj.sub_request_id
                                })
                            } else {
                                setSelectedDetail(null)
                            }
                            setViewMode('detail')
                        }}
                        style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            padding: '1rem', background: 'rgba(30,41,59,0.4)', borderRadius: '0.5rem',
                            border: '1px solid rgba(255,255,255,0.05)', cursor: 'pointer', transition: 'all 0.2s'
                        }}
                        onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.05)'}
                        onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(30,41,59,0.4)'}
                    >
                        <div style={{display: 'flex', alignItems: 'center', gap: '0.75rem', overflow: 'hidden'}}>
                            <div style={{width: '8px', height: '8px', borderRadius: '50%', background: statusColor, flexShrink: 0}}></div>
                            <span style={{fontWeight: 500, fontSize: '0.95rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}}>{fileObj.name}</span>
                        </div>
                        <div style={{display: 'flex', alignItems: 'center', gap: '0.75rem', flexShrink: 0}}>
                            <span style={{fontSize: '0.85rem', color: statusColor, fontWeight: 600}}>
                                {currentAction}
                            </span>
                            {onRerunFile && (currentAction === 'Completed' || currentAction === 'Failed') && (
                              <button
                                onClick={(e) => { e.stopPropagation(); onRerunFile(dataset, fileObj); }}
                                title={`Re-run ${fileObj.name}`}
                                style={{
                                  background: 'rgba(56,189,248,0.1)',
                                  border: '1px solid rgba(56,189,248,0.25)',
                                  color: 'var(--accent-color)',
                                  width: '28px',
                                  height: '28px',
                                  borderRadius: '6px',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontSize: '1rem',
                                  fontWeight: 700,
                                  transition: 'all 0.2s',
                                  flexShrink: 0
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(56,189,248,0.25)'; e.currentTarget.style.transform = 'rotate(90deg)'; }}
                                onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(56,189,248,0.1)'; e.currentTarget.style.transform = 'rotate(0deg)'; }}
                              >
                                ↻
                              </button>
                            )}
                        </div>
                    </div>
                )
            })}
            
            {expectedFiles.length === 0 && (
                <div style={{color: 'var(--text-secondary)', fontStyle: 'italic', padding: '1rem 0'}}>No files are actively tracking.</div>
            )}
        </div>

        {/* FILES SPLIT section — only for SplitICD when complete */}
        {isSplitICD && isComplete && Object.keys(splitData).length > 0 && (
          <div style={{display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem'}}>
            <div style={{fontWeight: 600, fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
              <span style={{fontSize: '1.1rem'}}>📑</span> FILES SPLIT
            </div>
            {Object.entries(splitData).map(([fileId, fileData]) => {
              const { fileName, subReqId, groups } = fileData;
              const sortedDocTypes = Object.keys(groups).sort((a, b) => {
                if (a === 'Other') return 1;
                if (b === 'Other') return -1;
                return a.localeCompare(b);
              });
              const totalPages = Object.values(groups).reduce((sum, arr) => sum + arr.length, 0);

              const isFileExpanded = collapsedSplitFiles[fileId] !== true;

              return (
                <div key={fileId} style={{
                  background: 'rgba(30,41,59,0.5)', borderRadius: '0.75rem',
                  border: '1px solid rgba(255,255,255,0.08)', overflow: 'hidden'
                }}>
                  {/* File header — clickable toggle */}
                  <div
                    onClick={() => setCollapsedSplitFiles(prev => ({...prev, [fileId]: isFileExpanded}))}
                    style={{
                      padding: '0.75rem 1rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      background: 'rgba(255,255,255,0.03)',
                      borderBottom: isFileExpanded ? '1px solid rgba(255,255,255,0.06)' : 'none',
                      cursor: 'pointer', transition: 'background 0.2s'
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.06)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255,255,255,0.03)'}
                  >
                    <div style={{display: 'flex', alignItems: 'center', gap: '0.6rem'}}>
                      <span style={{fontSize: '0.65rem', transition: 'transform 0.2s', transform: isFileExpanded ? 'rotate(90deg)' : 'rotate(0)', color: 'var(--text-secondary)'}}>▶</span>
                      <span style={{fontSize: '1rem'}}>📄</span>
                      <span style={{fontWeight: 600, fontSize: '0.9rem', color: 'var(--text-primary)'}}>{fileName}</span>
                    </div>
                    <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
                      <span style={{fontSize: '0.75rem', color: 'var(--text-secondary)', background: 'rgba(255,255,255,0.05)', padding: '0.2rem 0.5rem', borderRadius: '4px'}}>
                        {totalPages} pages → {sortedDocTypes.length} types
                      </span>
                    </div>
                  </div>

                  {/* Doc type groups — collapsible */}
                  {isFileExpanded && (
                  <div style={{padding: '0.5rem'}}>
                    {sortedDocTypes.map(docType => {
                      const pages = groups[docType];
                      const color = DOC_TYPE_COLORS[docType] || '#94a3b8';
                      const groupKey = `${fileId}_${docType}`;
                      const isExpanded = expandedDocTypes[groupKey] !== false; // default expanded

                      return (
                        <div key={docType} style={{
                          marginBottom: '0.4rem', borderRadius: '0.5rem', overflow: 'hidden',
                          border: `1px solid ${color}22`, background: `${color}08`
                        }}>
                          {/* Doc type header */}
                          <div
                            onClick={() => setExpandedDocTypes(prev => ({...prev, [groupKey]: !isExpanded}))}
                            style={{
                              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                              padding: '0.5rem 0.75rem', cursor: 'pointer', transition: 'background 0.2s'
                            }}
                            onMouseEnter={(e) => e.currentTarget.style.background = `${color}15`}
                            onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                          >
                            <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
                              <span style={{fontSize: '0.7rem', transition: 'transform 0.2s', transform: isExpanded ? 'rotate(90deg)' : 'rotate(0)'}}>▶</span>
                              <span style={{
                                fontWeight: 700, fontSize: '0.8rem', color: color,
                                padding: '0.15rem 0.5rem', borderRadius: '4px',
                                background: `${color}20`, border: `1px solid ${color}40`
                              }}>
                                {docType}
                              </span>
                              <span style={{fontSize: '0.75rem', color: 'var(--text-secondary)'}}>
                                ({pages.length} {pages.length === 1 ? 'page' : 'pages'})
                              </span>
                              {splitRuns[groupKey] && (() => {
                                const subDs = allDatasets.find(ds => ds.id === splitRuns[groupKey].requestId);
                                const subStatus = subDs?.status || 'processing';
                                const statusColor = subStatus === 'complete' ? '#4ade80' : subStatus === 'error' ? '#f87171' : '#facc15';
                                const statusText = subStatus === 'complete' ? '✅ Done' : subStatus === 'error' ? '❌ Error' : '⏳ Running';
                                return (
                                  <span style={{fontSize: '0.65rem', color: statusColor, fontWeight: 600, padding: '0.1rem 0.4rem', borderRadius: '4px', background: `${statusColor}15`, border: `1px solid ${statusColor}30`}}>
                                    {statusText}
                                  </span>
                                );
                              })()}
                            </div>
                            <div style={{fontSize: '0.7rem', color: 'var(--text-secondary)'}}>
                              {pages.map(p => `P${p.pageIndex + 1}`).join(', ')}
                            </div>
                          </div>

                          {/* Page thumbnails */}
                          {isExpanded && (
                            <div style={{padding: '0.5rem 0.75rem', paddingTop: 0}}>
                              <div style={{
                                display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem'
                              }}>
                                {pages.map((page, idx) => {
                                  const groupRun = splitRuns[groupKey];
                                  return (
                                    <div key={page.pageIndex} style={{
                                      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.3rem',
                                      width: '90px'
                                    }}>
                                      <div style={{
                                        width: '80px', height: '100px', borderRadius: '6px', overflow: 'hidden',
                                        border: `2px solid ${groupRun ? color : color + '40'}`, background: '#000',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        transition: 'border-color 0.2s, transform 0.2s', cursor: 'pointer',
                                        position: 'relative'
                                      }}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          // If a sub-run exists, view it inline
                                          if (groupRun) {
                                            const subDs = allDatasets.find(ds => ds.id === groupRun.requestId);
                                            setActiveSubRunId(groupRun.requestId);
                                            if (subDs && subDs.expectedFiles?.length > idx) {
                                              setSelectedFileObj(subDs.expectedFiles[idx]);
                                              setLocalPageIdx(0);
                                              if (subDs.expectedSteps?.length > 0) {
                                                setSelectedDetail({ stepName: subDs.expectedSteps[0], requestId: subDs.expectedFiles[idx].sub_request_id });
                                              } else {
                                                setSelectedDetail(null);
                                              }
                                            } else {
                                              // Still loading or fallback - use a placeholder
                                              const fallbackFile = subDs?.expectedFiles?.[0] || { id: '__loading__', name: 'Loading...', sub_request_id: groupRun.requestId, index: 0 };
                                              setSelectedFileObj(fallbackFile);
                                              setLocalPageIdx(0);
                                              setSelectedDetail(null);
                                            }
                                            setViewMode('detail');
                                            return;
                                          }
                                          // Otherwise navigate to parent SplitICD detail
                                          const fo = expectedFiles.find(f => f.id === fileId);
                                          if (fo) {
                                            setSelectedFileObj(fo);
                                            setLocalPageIdx(page.pageIndex);
                                            if (expectedSteps.includes('KPRotatePage')) {
                                              setSelectedDetail({ stepName: 'KPRotatePage', requestId: fo.sub_request_id });
                                            } else if (expectedSteps.length > 0) {
                                              setSelectedDetail({ stepName: expectedSteps[0], requestId: fo.sub_request_id });
                                            }
                                            setViewMode('detail');
                                          }
                                        }}
                                        onMouseEnter={(e) => { e.currentTarget.style.borderColor = color; e.currentTarget.style.transform = 'scale(1.05)'; }}
                                        onMouseLeave={(e) => { e.currentTarget.style.borderColor = groupRun ? color : color + '40'; e.currentTarget.style.transform = 'scale(1)'; }}
                                      >
                                        <img
                                          src={`${BACKEND_URL}/logs/${subReqId}/KPRotatePage/output/page_${page.pageIndex}.jpg?v=${cacheNonce}`}
                                          alt={`Page ${page.pageIndex + 1}`}
                                          loading="lazy"
                                          decoding="async"
                                          fetchpriority="low"
                                          style={{width: '100%', height: '100%', objectFit: 'cover'}}
                                          onError={(e) => {
                                            e.target.style.display = 'none';
                                            e.target.parentElement.innerHTML = `<span style="color:#555;font-size:0.7rem">No img</span>`;
                                          }}
                                        />
                                        {groupRun && (
                                          <div style={{
                                            position: 'absolute', bottom: 0, left: 0, right: 0,
                                            background: `${color}cc`, padding: '1px 0',
                                            fontSize: '0.55rem', color: '#fff', textAlign: 'center', fontWeight: 600
                                          }}>
                                            View Run
                                          </div>
                                        )}
                                      </div>
                                      <span style={{fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: 500}}>
                                        P{page.pageIndex + 1}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>

                              {/* Method selector + Run button */}
                              {onRunPages && (
                                <div style={{
                                  display: 'flex', alignItems: 'center', gap: '0.5rem',
                                  padding: '0.5rem 0', borderTop: `1px solid ${color}20`
                                }}>
                                  <select
                                    value={groupMethods[groupKey] || ''}
                                    onChange={(e) => { e.stopPropagation(); setGroupMethods(prev => ({...prev, [groupKey]: e.target.value})); }}
                                    onClick={(e) => e.stopPropagation()}
                                    style={{
                                      flex: 1, padding: '0.35rem 0.5rem', borderRadius: '6px',
                                      background: 'rgba(30,41,59,0.8)', color: '#fff',
                                      border: '1px solid rgba(255,255,255,0.15)', fontSize: '0.75rem',
                                      cursor: 'pointer', outline: 'none'
                                    }}
                                  >
                                    <option value="">Select method...</option>
                                    {methods.map(m => <option key={m} value={m}>{m}</option>)}
                                  </select>
                                  <button
                                    disabled={!groupMethods[groupKey] || runningGroups[groupKey]}
                                    onClick={(e) => { e.stopPropagation(); handleGroupRun(groupKey, subReqId, docType, pages); }}
                                    style={{
                                      padding: '0.35rem 0.75rem', borderRadius: '6px',
                                      background: groupMethods[groupKey] ? `${color}30` : 'rgba(255,255,255,0.05)',
                                      border: `1px solid ${groupMethods[groupKey] ? color + '60' : 'rgba(255,255,255,0.1)'}`,
                                      color: groupMethods[groupKey] ? color : '#666',
                                      fontSize: '0.75rem', fontWeight: 600, cursor: groupMethods[groupKey] ? 'pointer' : 'default',
                                      display: 'flex', alignItems: 'center', gap: '0.3rem',
                                      transition: 'all 0.2s', whiteSpace: 'nowrap'
                                    }}
                                  >
                                    {runningGroups[groupKey] ? '⏳ Running...' : '🚀 Run'}
                                  </button>
                                  {splitRuns[groupKey] && (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const subDs = allDatasets.find(ds => ds.id === splitRuns[groupKey].requestId);
                                        setActiveSubRunId(splitRuns[groupKey].requestId);
                                        if (subDs && subDs.expectedFiles?.length > 0) {
                                          setSelectedFileObj(subDs.expectedFiles[0]);
                                          setLocalPageIdx(0);
                                          if (subDs.expectedSteps?.length > 0) {
                                            setSelectedDetail({ stepName: subDs.expectedSteps[0], requestId: subDs.expectedFiles[0].sub_request_id });
                                          } else {
                                            setSelectedDetail(null);
                                          }
                                        } else {
                                          setSelectedFileObj({ id: '__loading__', name: 'Loading...', sub_request_id: splitRuns[groupKey].requestId, index: 0 });
                                          setLocalPageIdx(0);
                                          setSelectedDetail(null);
                                        }
                                        setViewMode('detail');
                                      }}
                                      style={{
                                        padding: '0.35rem 0.6rem', borderRadius: '6px',
                                        background: `${color}20`, border: `1px solid ${color}40`,
                                        color: color, fontSize: '0.7rem', fontWeight: 600,
                                        cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.3rem',
                                        transition: 'all 0.2s'
                                      }}
                                    >
                                      🔍 View Results
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  )
}
