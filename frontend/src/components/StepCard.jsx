import { useState, useEffect, useMemo } from 'react'

const BACKEND_URL = 'http://localhost:8000'

export default function StepCard({ step, totalPages = 1, localPageIdx = 0, cacheNonce }) {
  // 1. Memoized core identifiers (ENSURE DEFINITION BEFORE HOOKS)
  const safeQueryName = useMemo(() => {
    return step.original_module_name || step.originalModuleName || (step.moduleName ? step.moduleName.split(']').pop().trim() : 'Unknown');
  }, [step.original_module_name, step.originalModuleName, step.moduleName]);

  const safeRequestId = useMemo(() => {
    return step.request_id || step.requestId;
  }, [step.request_id, step.requestId]);

  const isFinished = step.status === 'finished';
  const expanded = true;

  // 2. State hooks
  const [moduleRawJson, setModuleRawJson] = useState(null);
  const [isLoadingJson, setIsLoadingJson] = useState(false);
  const [textContentMap, setTextContentMap] = useState({}); // { pageIdx: { text, inputText } }
  const [selectedCrop, setSelectedCrop] = useState(null);
  const [localViewMode, setLocalViewMode] = useState('auto'); // 'auto', 'json', 'text', 'image'

  // 3. Reset everything when module or ID changes
  useEffect(() => {
    setModuleRawJson(null);
    setIsLoadingJson(false);
    setTextContentMap({});
  }, [safeRequestId, safeQueryName, cacheNonce]);
  // 4. Fetch moduleRawJson ONLY ONCE per module/nonce
  useEffect(() => {
    if (!isFinished || moduleRawJson || isLoadingJson) return;

    let cancelled = false;
    const controller = new AbortController();

    const fetchModuleJson = async () => {
      setIsLoadingJson(true);
      try {
        const timestamp = isFinished ? `v=${cacheNonce}` : `t=${new Date().getTime()}`;
        const jsonUri = `${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/output/result.json?${timestamp}`;
        
        const res = await fetch(jsonUri, { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) {
            setModuleRawJson(data);
          }
        } else {
          if (!cancelled) setModuleRawJson({}); // Empty object fallback to allow page-only loading
        }
      } catch (e) {
        if (!cancelled) {
          console.warn("Failed to load module JSON", e);
          setModuleRawJson({});
        }
      } finally {
        if (!cancelled) setIsLoadingJson(false);
      }
    };

    fetchModuleJson();
    return () => { 
      cancelled = true; 
      controller.abort(); 
    };
  }, [isFinished, safeQueryName, safeRequestId, cacheNonce]);

  // 4. Memoized JSON string to prevent UI lag (Optimized for instant rendering)
  const jsonString = useMemo(() => {
    // 4.1 Synchronous Extraction of current page JSON
    let activeJson = moduleRawJson;
    if (activeJson && typeof activeJson === 'object') {
        const key = `page_${localPageIdx}`;
        if (activeJson[key] !== undefined) activeJson = activeJson[key];
        else if (Array.isArray(activeJson)) activeJson = activeJson[localPageIdx];
    }
    if (!activeJson) return null;

    try {
        const COORDINATE_STEPS = ['KPRotate', 'Layout', 'Detect', 'Rotate'];
        const isCoordinateStep = COORDINATE_STEPS.some(s => safeQueryName.includes(s));
        if (isCoordinateStep) return JSON.stringify(activeJson, null, 2);

        // Helper: numpy array detector
        const isNumpyLikeArray = (arr) => {
            if (!Array.isArray(arr) || arr.length === 0) return false;
            const first = arr[0];
            if (Array.isArray(first)) {
                if (first.length > 3 && first.every(v => typeof v === 'number')) return true;
                if (Array.isArray(first[0])) return true;
                if (first.length > 0 && arr.length > 10) return true;
            }
            if (arr.length > 50 && typeof first === 'number') return true;
            return false;
        };

        const filterHeavyData = (obj) => {
            if (obj === null || typeof obj !== 'object') return obj;
            if (Array.isArray(obj)) {
                if (isNumpyLikeArray(obj)) return `[NumpyArray... hidden]`;
                if (obj.length > 20) return `[Array: ${obj.length} items... hidden]`;
                return obj.map(item => filterHeavyData(item));
            }
            const filtered = {};
            for (const key of Object.keys(obj)) {
                const kLower = key.toLowerCase();
                const val = obj[key];
                if (kLower === 'crops') { filtered[key] = `[Array: ${val.length} crops]`; continue; }
                if (typeof val === 'string' && val.length > 1000) { filtered[key] = `[Data hidden]`; continue; }
                filtered[key] = filterHeavyData(val);
            }
            return filtered;
        };

        return JSON.stringify(filterHeavyData(activeJson), null, 2);
    } catch (e) { return "Error"; }
  }, [moduleRawJson, localPageIdx, safeQueryName]);

  // 5. SYNCHRONOUS DERIVED STATE (Zero lag Image/JSON paths)
  const results = useMemo(() => {
    const imgTs = isFinished ? `?v=${cacheNonce}` : `?t=${new Date().getTime()}`;
    const inputImages = [`${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/input/page_${localPageIdx}.jpg${imgTs}`];
    let outputImages = [`${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/output/page_${localPageIdx}.jpg${imgTs}`];
    if (safeQueryName === 'KPRotatePage') {
        outputImages = [`${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/output/viz_page_${localPageIdx}.jpg${imgTs}`];
    }

    // Extract JSON part instantly
    let pJson = undefined;
    if (moduleRawJson && typeof moduleRawJson === 'object') {
        const key = `page_${localPageIdx}`;
        if (moduleRawJson[key] !== undefined) pJson = moduleRawJson[key];
        else if (Array.isArray(moduleRawJson)) pJson = moduleRawJson[localPageIdx];
        else pJson = moduleRawJson;
    }

    // Mix in async assets if they exist
    const asyncData = textContentMap[localPageIdx] || {};

    return {
        json: pJson,
        inputSrcs: inputImages,
        outputSrcs: outputImages,
        textContent: asyncData.text,
        inputTextContent: asyncData.inputText,
        pageIdx: localPageIdx
    };
  }, [moduleRawJson, localPageIdx, textContentMap, isFinished, safeQueryName, safeRequestId, cacheNonce]);

  // 6. Background Asset Fetching (Enriches textContentMap)
  useEffect(() => {
    if (!isFinished || !expanded) return;
    if (textContentMap[localPageIdx]) return; // Already cached

    let cancelled = false;
    const controller = new AbortController();

    const fetchAssets = async () => {
        const textModules = ['OCR', 'Text', 'Extract', 'Reconstruct', 'Table', 'Classifier'];
        if (!textModules.some(m => safeQueryName.includes(m))) return;

        const fetchOne = async (uris) => {
            for (const uri of uris) {
                try {
                    const r = await fetch(uri, { signal: controller.signal });
                    if (r.ok) return await r.text();
                } catch (e) {}
            }
            return null;
        };

        const [text, inputText] = await Promise.all([
            fetchOne([
                `${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/output/page_${localPageIdx}.txt?v=${cacheNonce}`,
                `${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/output/doc_text.txt?v=${cacheNonce}`,
                `${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/output/log.txt?v=${cacheNonce}`
            ]),
            fetchOne([
                `${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/input/page_${localPageIdx}.txt?v=${cacheNonce}`,
                `${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/input/doc_text.txt?v=${cacheNonce}`
            ])
        ]);

        if (!cancelled) {
            setTextContentMap(prev => ({
                ...prev,
                [localPageIdx]: { text, inputText }
            }));
        }
    };
    
    // Also trigger pre-fetch for ±5 pages images (silent)
    const imgTs = isFinished ? `?v=${cacheNonce}` : `?t=${new Date().getTime()}`;
    for (let i = localPageIdx - 5; i <= localPageIdx + 5; i++) {
        if (i >= 0 && i < totalPages && i !== localPageIdx) {
            let nextUrl = `${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/output/page_${i}.jpg${imgTs}`;
            if (safeQueryName === 'KPRotatePage') nextUrl = `${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/output/viz_page_${i}.jpg${imgTs}`;
            fetch(nextUrl, { signal: controller.signal, priority: 'low' }).catch(() => {});
        }
    }

    fetchAssets();
    return () => { cancelled = true; controller.abort(); };
  }, [localPageIdx, isFinished, safeQueryName, safeRequestId, cacheNonce, expanded, totalPages]);


  return (
    <div className="step-card-content" style={{padding: '1rem', background: 'rgba(30, 41, 59, 0.4)', minHeight: '200px'}}>
      {(!results && isFinished) && <div style={{color: 'var(--text-secondary)', padding: '2rem', textAlign: 'center'}}>Loading module details...</div>}
      {results && (
        <div style={{display: 'flex', flexDirection: 'column', gap: '1rem'}}>
          {/* Crop Result Grid (For VLM OCR steps - FULL WIDTH) */}
          {results.json && results.json.crops && results.json.crops.length > 0 && (
            <div style={{
                marginTop: '0.5rem', 
                padding: '1rem', 
                background: 'rgba(15, 23, 42, 0.4)', 
                borderRadius: '12px',
                border: '1px solid rgba(255, 255, 255, 0.05)'
            }}>
              <h4 style={{
                color: 'var(--accent-primary)', marginBottom: '1rem', fontSize: '0.85rem', fontWeight: 700,
                letterSpacing: '1px', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '0.5rem'
              }}>
                <span style={{width: '8px', height: '8px', background: 'var(--accent-primary)', borderRadius: '50%'}}></span>
                VLM OCR CROPS (Page {localPageIdx + 1})
              </h4>
              <div style={{
                display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '1rem',
                maxHeight: '600px', overflowY: 'auto', paddingRight: '0.5rem'
              }}>
                {results.json.crops
                  .filter(crop => String(crop.page) == String(localPageIdx))
                  .map((crop, idx) => (
                  <div key={idx} 
                  onClick={() => setSelectedCrop(crop)}
                  style={{
                    display: 'flex', background: 'rgba(30, 41, 59, 0.8)', borderRadius: '8px', overflow: 'hidden',
                    border: '1px solid rgba(255, 255, 255, 0.1)', height: '110px', transition: 'all 0.2s ease', cursor: 'pointer'
                  }} 
                  >
                    <div style={{
                      width: '110px', minWidth: '110px', background: '#000', 
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      borderRight: '1px solid rgba(255, 255, 255, 0.1)'
                    }}>
                      <img 
                        src={`${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/output/${crop.image}`} 
                        alt="crop" 
                        style={{maxWidth: '100%', maxHeight: '100%', objectFit: 'contain'}}
                        loading="lazy"
                      />
                    </div>
                    <div style={{padding: '0.75rem', flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column'}}>
                      <div style={{
                         fontSize: '0.65rem', color: '#aaa', fontWeight: 600, marginBottom: '0.25rem', textTransform: 'uppercase',
                         background: 'rgba(255,255,255,0.05)', padding: '2px 6px', borderRadius: '4px', alignSelf: 'flex-start'
                      }}>
                        {crop.label}
                      </div>
                      <div style={{
                        fontSize: '0.8rem', color: 'var(--text-primary)', overflowY: 'auto',
                        whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: '1.4'
                      }}>
                        {crop.text}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Accuracy Full-width Table */}
          {safeQueryName.includes('Accuracy') && results.json && results.json.details && (
              <div className="accuracy-viewer-full" style={{
                  marginTop: '1rem', padding: '1.5rem', background: 'rgba(15, 23, 42, 0.6)', 
                  borderRadius: '12px', border: '1px solid var(--accent-color)', 
                  boxShadow: '0 4px 20px rgba(0,0,0,0.3)'
              }}>
                  <div style={{marginBottom: '1rem', padding: '0.6rem 1rem', background: 'rgba(56, 189, 248, 0.1)', borderRadius: '8px', border: '1px solid rgba(56, 189, 248, 0.3)'}}>
                      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem'}}>
                        <span style={{color: 'var(--accent-color)', fontWeight: 700, fontSize: '0.75rem', letterSpacing: '1px'}}>OVERALL ACCURACY</span>
                        <span style={{color: '#fff', fontSize: '1.2rem', fontWeight: 800}}>{((results.json.summary?.avg_accuracy || 0) * 100).toFixed(2)}%</span>
                      </div>
                      <div style={{height: '5px', background: 'rgba(255,255,255,0.1)', borderRadius: '3px', overflow: 'hidden'}}>
                          <div style={{height: '100%', width: `${(results.json.summary?.avg_accuracy || 0) * 100}%`, background: (results.json.summary?.avg_accuracy || 0) > 0.9 ? '#10b981' : (results.json.summary?.avg_accuracy || 0) > 0.7 ? '#f59e0b' : '#ef4444', transition: 'width 1s ease-out'}}></div>
                      </div>
                  </div>
                  <div style={{maxHeight: '600px', overflowY: 'auto', paddingRight: '0.5rem'}}>
                    <table style={{width: '100%', borderCollapse: 'separate', borderSpacing: '0 4px', color: '#e2e8f0'}}>
                        <thead>
                            <tr style={{textAlign: 'left'}}>
                                <th style={{padding: '0.75rem', color: 'var(--accent-color)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '1px'}}>Field</th>
                                <th style={{padding: '0.75rem', color: 'var(--accent-color)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '1px'}}>Ground Truth</th>
                                <th style={{padding: '0.75rem', color: 'var(--accent-color)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '1px'}}>Prediction</th>
                                <th style={{padding: '0.75rem', color: 'var(--accent-color)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '1px', textAlign: 'right'}}>Score</th>
                            </tr>
                        </thead>
                        <tbody>
                            {Array.isArray(results.json.details) && results.json.details.map((row, idx) => (
                                <tr key={idx} style={{background: 'rgba(30, 41, 59, 0.4)', borderRadius: '4px', fontSize: '0.75rem'}}>
                                    <td style={{padding: '0.4rem 0.75rem', fontWeight: 600, color: row.score < 1 ? '#f87171' : '#94a3b8', borderTopLeftRadius: '4px', borderBottomLeftRadius: '4px'}}>{row.field}</td>
                                    <td style={{padding: '0.4rem 0.75rem', color: '#94a3b8', fontStyle: 'italic'}}>{row.label || '-'}</td>
                                    <td style={{padding: '0.4rem 0.75rem', color: row.score < 1 ? '#fca5a5' : '#fff'}}>{row.predict || '-'}</td>
                                    <td style={{padding: '0.4rem 0.75rem', textAlign: 'right', fontWeight: 800, color: row.score > 0.9 ? '#10b981' : row.score > 0 ? '#f59e0b' : '#ef4444', borderTopRightRadius: '4px', borderBottomRightRadius: '4px'}}>
                                        {(row.score * 100).toFixed(0)}%
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                  </div>
              </div>
          )}

          {/* Pagination removed from here, moved to Timeline header */}

          {/* Side-by-Side Comparison Area (Hidden for Accuracy) */}
          {!safeQueryName.includes('Accuracy') && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', width: '100%', marginTop: '1rem', borderTop: '1px solid var(--border-color)', paddingTop: '1rem' }}>
              {/* Input Column */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  <div style={{ fontWeight: 600, color: 'var(--text-secondary)', letterSpacing: '1px', fontSize: '0.9rem', textAlign: 'center' }}>INPUT</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                      {results.inputSrcs && results.inputSrcs.length > 0 ? results.inputSrcs.map((src, i) => (
                          <ZoomableImage key={`in_${i}`} src={src} />
                      )) : <div style={{textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)', background: 'rgba(0,0,0,0.1)', borderRadius: '0.5rem'}}>No input images recorded</div>}
                  </div>
              </div>

              {/* Output Column */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 0.5rem' }}>
                      <div style={{ fontWeight: 600, color: 'var(--accent-color)', letterSpacing: '1px', fontSize: '0.9rem' }}>OUTPUT</div>
                      <div style={{ display: 'flex', background: 'rgba(255,255,255,0.05)', borderRadius: '6px', padding: '2px' }}>
                          {['auto', 'image', 'json', 'text'].map(mode => (
                              <button
                                  key={mode}
                                  onClick={() => setLocalViewMode(mode)}
                                  style={{
                                      background: localViewMode === mode ? 'var(--accent-color)' : 'transparent',
                                      color: localViewMode === mode ? '#000' : '#888',
                                      border: 'none',
                                      padding: '2px 8px',
                                      borderRadius: '4px',
                                      fontSize: '0.65rem',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                      textTransform: 'uppercase',
                                      transition: 'all 0.2s'
                                  }}
                              >
                                  {mode}
                              </button>
                          ))}
                      </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', flex: 1, position: 'relative' }}>
                      {(() => {
                          const moduleName = step.originalModuleName || step.moduleName;
                          // Accuracy is handled above
                          if (moduleName.includes('Accuracy')) return null;

                          const effectiveMode = localViewMode === 'auto' ? (
                              (results.json && (results.json.crops || moduleName.includes('Extract') || moduleName.includes('Postprocess') || moduleName.includes('CheckColor') || moduleName.includes('Classify'))) ? 'json' :
                              (moduleName.includes('GenerateText') && results.textContent) ? 'text' :
                              (results.outputSrcs && results.outputSrcs.length > 0) ? 'image' : 
                              (results.textContent || results.inputTextContent) ? 'text' : 'json'
                          ) : localViewMode;

                          if (effectiveMode === 'json' && results.json) {
                              return (
                                  <div className="json-viewer-inline" style={{
                                      padding: '1rem', background: 'rgba(0, 0, 0, 0.4)', borderRadius: '0.5rem', border: '1px solid var(--accent-color)', overflow: 'auto', position: 'absolute', top: 0, bottom: 0, left: 0, right: 0
                                  }}>
                                      <pre style={{margin: 0, fontSize: '0.85rem', color: '#93c5fd', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: '"JetBrains Mono", monospace'}}>
                                          {jsonString}
                                      </pre>
                                  </div>
                              );
                          }
                          if (effectiveMode === 'text' && (results.textContent || results.inputTextContent)) {
                              return (
                                  <div style={{ display: 'flex', gap: '1rem', width: '100%', height: '600px' }}>
                                      {results.inputTextContent && (
                                          <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                                              <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '0.5rem', letterSpacing: '1px' }}>INPUT TEXT</div>
                                              <div className="text-viewer-inline" style={{ flex: 1, padding: '1rem', background: 'rgba(15, 23, 42, 0.4)', borderRadius: '0.5rem', border: '1px solid rgba(255,255,255,0.1)', overflow: 'auto' }}>
                                                  <pre style={{ margin: 0, fontSize: '0.9rem', color: '#e2e8f0', whiteSpace: 'pre-wrap', fontFamily: '"JetBrains Mono", monospace', lineHeight: '1.5' }}>{results.inputTextContent}</pre>
                                              </div>
                                          </div>
                                      )}
                                      {results.textContent && (
                                          <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                                              <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--accent-color)', marginBottom: '0.5rem', letterSpacing: '1px' }}>OUTPUT TEXT</div>
                                              <div className="text-viewer-inline" style={{ flex: 1, padding: '1rem', background: 'rgba(15, 23, 42, 0.4)', borderRadius: '0.5rem', border: '1px solid var(--accent-color)', overflow: 'auto' }}>
                                                  <pre style={{ margin: 0, fontSize: '0.9rem', color: '#e2e8f0', whiteSpace: 'pre-wrap', fontFamily: '"JetBrains Mono", monospace', lineHeight: '1.5' }}>{results.textContent}</pre>
                                              </div>
                                          </div>
                                      )}
                                  </div>
                              );
                          }
                          if (effectiveMode === 'image' && results.outputSrcs && results.outputSrcs.length > 0) {
                              return results.outputSrcs.map((src, i) => (
                                  <ZoomableImage key={`out_${i}`} src={src} />
                              ));
                          }
                          return <div style={{textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)', background: 'rgba(0,0,0,0.1)', borderRadius: '0.5rem', flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>No {effectiveMode} output available</div>;
                      })()}
                  </div>
              </div>
            </div>
          )}

          {/* Full-width JSON viewer for other steps */}
          {results.json && (results.json.error || !(results.json.crops || (step.originalModuleName || step.moduleName).includes('Extract') || (step.originalModuleName || step.moduleName).includes('Postprocess') || (step.originalModuleName || step.moduleName).includes('CheckColor') || (step.originalModuleName || step.moduleName).includes('Accuracy') || (step.originalModuleName || step.moduleName).includes('Classify'))) && (
            <div className="json-viewer" style={{
                marginTop: '1.5rem', padding: '1rem', background: 'rgba(0, 0, 0, 0.4)', borderRadius: '0.5rem', border: '1px solid rgba(255, 255, 255, 0.05)', maxHeight: '500px', overflow: 'auto'
            }}>
                <div style={{fontSize: '0.85rem', color: results.json.error ? '#f87171' : '#60a5fa', marginBottom: '0.5rem', fontWeight: 700, letterSpacing: '1px', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '0.25rem'}}>
                   {results.json.error ? '⚠️ JSON PARSE ERROR' : '📊 DATA OBJECT (JSON)'}
                </div>
                <pre style={{margin: 0, fontSize: '0.85rem', color: results.json.error ? '#fca5a5' : '#93c5fd', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: '"JetBrains Mono", monospace'}}>{jsonString}</pre>
            </div>
          )}
        </div>
      )}
      {/* Crop Magnifier Modal */}
      {selectedCrop && (
        <div style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(0, 0, 0, 0.85)', zIndex: 9999,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '2rem', backdropFilter: 'blur(8px)'
        }} onClick={() => setSelectedCrop(null)}>
            <div style={{
                background: '#1e293b', width: '90%', maxWidth: '1000px', height: '70vh',
                borderRadius: '16px', display: 'flex', position: 'relative',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
                border: '1px solid rgba(255, 255, 255, 0.1)', overflow: 'hidden'
            }} onClick={e => e.stopPropagation()}>
                <button 
                    onClick={() => setSelectedCrop(null)}
                    style={{
                        position: 'absolute', top: '1rem', right: '1rem',
                        background: 'rgba(255,255,255,0.1)', border: 'none',
                        color: '#fff', width: '32px', height: '32px',
                        borderRadius: '50%', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        zIndex: 10
                    }}
                >✕</button>
                <div style={{ flex: '1.2', background: '#0a0f18', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
                    <img 
                      src={`${BACKEND_URL}/logs/${safeRequestId}/${safeQueryName}/output/${selectedCrop.image}`} 
                      alt="magnified" 
                      style={{maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', boxShadow: '0 0 30px rgba(0,0,0,0.5)'}}
                    />
                </div>
                <div style={{ flex: '1', padding: '2rem', display: 'flex', flexDirection: 'column', borderLeft: '1px solid rgba(255, 255, 255, 0.1)', background: '#111827' }}>
                    <div style={{fontSize: '0.75rem', color: 'var(--accent-primary)', fontWeight: 700, letterSpacing: '2px', marginBottom: '1rem', textTransform: 'uppercase'}}>
                        RESULT DETAILS - {selectedCrop.label}
                    </div>
                    <div style={{
                        flex: 1, overflowY: 'auto', fontSize: '1.2rem', lineHeight: '1.6', color: '#e2e8f0', whiteSpace: 'pre-wrap',
                        background: 'rgba(0,0,0,0.2)', padding: '1.5rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.05)'
                    }}>
                        {selectedCrop.text}
                    </div>
                </div>
            </div>
        </div>
      )}
    </div>
  )
}

function ZoomableImage({ src }) {
    const [status, setStatus] = useState('loading') // loading, loaded, error
    const [zoom, setZoom] = useState(1)

    // Reset status when src changes
    useEffect(() => {
        // Optimization: check if image might already be in browser cache
        const img = new Image();
        img.src = src;
        if (img.complete) {
            setStatus('loaded');
        } else {
            setStatus('loading');
        }
        setZoom(1);
    }, [src]);


    if (status === 'error') return (
        <div style={{textAlign: 'center', padding: '2rem', color: 'var(--error-color)', background: 'rgba(255,0,0,0.05)', borderRadius: '0.5rem'}}>
            Failed to load image. It might not have been generated for this step.
        </div>
    );

    const btnStyle = {
        background: 'rgba(30, 41, 59, 0.8)',
        border: '1px solid rgba(255,255,255,0.2)',
        color: '#fff',
        padding: '0.25rem 0.75rem',
        borderRadius: '0.25rem',
        cursor: 'pointer',
        fontSize: '0.8rem',
        fontWeight: 600,
        backdropFilter: 'blur(4px)'
    }

    return (
        <div style={{ position: 'relative' }}>
            {status === 'loading' && (
                <div style={{ 
                    height: '70vh', 
                    borderRadius: '0.5rem', 
                    border: '1px dashed rgba(255,255,255,0.2)',
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: 'center', 
                    color: 'var(--text-secondary)',
                    background: 'rgba(0,0,0,0.3)',
                    flexDirection: 'column',
                    gap: '1rem'
                }}>
                    <div className="spinner" style={{ width: '40px', height: '40px', borderWidth: '3px' }} />
                    <span style={{ fontSize: '0.85rem', fontWeight: 600, letterSpacing: '1px' }}>LOADING HIGH-RES IMAGE...</span>
                </div>
            )}
            <div style={{ display: status === 'loading' ? 'none' : 'block', position: 'relative' }}>
            <div style={{ 
                position: 'relative', 
                height: '70vh', 
                border: '1px solid rgba(255,255,255,0.1)', 
                overflow: 'auto', 
                borderRadius: '0.5rem', 
                background: 'rgba(0,0,0,0.5)',
                display: 'flex',
                flexDirection: 'column'
            }}>
                <div style={{ 
                    position: 'sticky', top: 0, left: 0, 
                    display: 'flex', gap: '0.5rem', zIndex: 10, 
                    padding: '0.75rem',
                    background: 'linear-gradient(to bottom, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0) 100%)'
                }}>
                    <button onClick={() => setZoom(z => z + 0.25)} style={btnStyle}>Zoom In ➕</button>
                    <button onClick={() => setZoom(z => Math.max(0.25, z - 0.25))} style={btnStyle}>Zoom Out ➖</button>
                    <button onClick={() => setZoom(1)} style={btnStyle}>Fit</button>
                </div>
                
                <div style={{ 
                    flexGrow: 1, 
                    display: 'flex', justifyContent: 'center', alignItems: 'center', 
                    padding: '0.5rem',
                    /* When fitted, we want no extra scrolling space for safety */
                    overflow: zoom === 1 ? 'hidden' : 'visible'
                }}>
                    {src && (
                        <img 
                            src={src} 
                            onLoad={() => setStatus('loaded')}
                            onError={() => setStatus('error')}
                            style={{ 
                                width: zoom === 1 ? '100%' : `${zoom * 100}%`, 
                                maxHeight: zoom === 1 ? '100%' : 'none',
                                objectFit: 'contain',
                                transition: 'width 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                                display: 'block'
                            }}
                            alt="Output"
                        />
                    )}
                </div>
            </div>
        </div>
        </div>
    )
}
