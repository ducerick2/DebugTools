import React, { useState, useEffect } from "react";

const BACKEND_URL = 'http://localhost:8000';

export default function LogDebugDetail({ dataset, onBack }) {
  const [stats, setStats] = useState({});
  const [loading, setLoading] = useState(true);
  const [exportModal, setExportModal] = useState({ show: false, type: '', stepName: '' });
  const [exportPath, setExportPath] = useState('/data/ducbm3/export');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    fetchStats();
  }, [dataset.id]);

  const fetchStats = async () => {
    try {
      const res = await fetch(`${BACKEND_URL}/datasets/${dataset.id}/accuracy`);
      const data = await res.json();
      setStats(data.stats || {});
    } catch (err) {
      console.error("Failed to fetch stats", err);
    } finally {
      setLoading(false);
    }
  };

  // Listen for acc_update events if dataset is processing
  // (In a real app, App.jsx might pass these down, but for simplicity we can just rely on dataset prop updates
  // if App.jsx updates the dataset object correctly. Currently App.jsx doesn't have acc_update logic yet).
  
  // Group fields for better display (optional logic)
  const fields = Object.entries(stats).sort(([a], [b]) => a.localeCompare(b));

  const handleExportAccuracy = async (fileType) => {
    setExporting(true);
    try {
      const res = await fetch(`${BACKEND_URL}/export/accuracy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          request_id: dataset.id, 
          save_path: `${exportPath}/accuracy_${dataset.name}.${fileType === 'excel' ? 'xlsx' : 'csv'}`,
          file_type: fileType
        })
      });
      const data = await res.json();
      alert(`Exported successfully to: ${data.path}`);
      setExportModal({ show: false, type: '', stepName: '' });
    } catch (err) {
      alert("Export failed: " + err.message);
    } finally {
      setExporting(false);
    }
  };

  const handleExportStepInput = async () => {
    setExporting(true);
    try {
      const res = await fetch(`${BACKEND_URL}/export/step-inputs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          request_id: dataset.id, 
          step_name: exportModal.stepName,
          save_path: `${exportPath}/${dataset.name}_${exportModal.stepName}_failed`
        })
      });
      const data = await res.json();
      if (data.status === 'warning') {
        alert(data.message);
      } else {
        alert(`Exported ${data.count} failed inputs to: ${data.path}`);
      }
      setExportModal({ show: false, type: '', stepName: '' });
    } catch (err) {
      alert("Export failed: " + err.message);
    } finally {
      setExporting(false);
    }
  };

  // Count failures per step from dataset.stepsMap
  const stepFailures = {};
  if (dataset.stepsMap) {
    Object.values(dataset.stepsMap).forEach(val => {
      if (val.isMarkedFailed) {
        const sName = val.originalModuleName;
        stepFailures[sName] = (stepFailures[sName] || 0) + 1;
      }
    });
  }

  return (
    <div className="log-debug-detail" style={{ padding: '1rem', height: '100%', overflowY: 'auto', background: 'var(--bg-primary)' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '2rem' }}>
        <button onClick={onBack} className="back-btn" style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', background: 'transparent', color: '#fff', cursor: 'pointer' }}>
          ← Back
        </button>
        <div>
          <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#fff' }}>Analytics: {dataset.name}</h2>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Live Accuracy Tracking & Step Debugging</span>
        </div>
        <div style={{ marginLeft: 'auto' }}>
           <button 
             onClick={() => setExportModal({ show: true, type: 'accuracy', stepName: '' })}
             className="primary-btn" 
             style={{ padding: '8px 20px', fontSize: '0.85rem' }}
           >
             Export Report
           </button>
        </div>
      </div>

      <div className="debug-content-grid" style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '1.5rem' }}>
        {/* Left: Accuracy Table */}
        <div style={{ background: 'rgba(255,255,255,0.02)', borderRadius: '16px', border: '1px solid rgba(255,255,255,0.05)', padding: '1.5rem' }}>
          <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#fff', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>📈</span> Aggregate Accuracy Table
          </h3>
          
          {loading ? (
             <div style={{ padding: '2rem', textAlign: 'center' }}>Loading fields...</div>
          ) : (
            <div className="custom-table-container" style={{ maxHeight: '600px', overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: 'rgba(255,255,255,0.05)', textAlign: 'left' }}>
                    <th style={{ padding: '12px', fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Field Name</th>
                    <th style={{ padding: '12px', fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Total</th>
                    <th style={{ padding: '12px', fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Success</th>
                    <th style={{ padding: '12px', fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Accuracy %</th>
                  </tr>
                </thead>
                <tbody>
                  {fields.map(([field, data]) => {
                    const accValue = data.total > 0 ? (data.success / data.total * 100) : 0;
                    return (
                      <tr key={field} style={{ borderBottom: '1px solid rgba(255,255,255,0.03)' }}>
                        <td style={{ padding: '12px', fontSize: '0.9rem', color: '#cbd5e1' }}>{field}</td>
                        <td style={{ padding: '12px', fontSize: '0.9rem' }}>{data.total}</td>
                        <td style={{ padding: '12px', fontSize: '0.9rem' }}>{data.success.toFixed(2)}</td>
                        <td style={{ padding: '12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div style={{ flex: 1, height: '6px', background: 'rgba(255,255,255,0.05)', borderRadius: '3px', overflow: 'hidden' }}>
                              <div style={{ width: `${accValue}%`, height: '100%', background: accValue > 90 ? '#10b981' : accValue > 70 ? '#f59e0b' : '#ef4444' }}></div>
                            </div>
                            <span style={{ fontSize: '0.85rem', fontWeight: 600, minWidth: '45px', color: accValue > 90 ? '#10b981' : accValue > 70 ? '#f59e0b' : '#ef4444' }}>
                              {accValue.toFixed(1)}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right: Step Failures */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <div style={{ background: 'rgba(255,255,255,0.02)', borderRadius: '16px', border: '1px solid rgba(255,255,255,0.05)', padding: '1.5rem' }}>
            <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#fff', marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>🔍</span> Pipeline Step Debugger
            </h3>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {(dataset.expectedSteps || []).map(step => {
                const count = stepFailures[step] || 0;
                return (
                  <div key={step} style={{ 
                    padding: '12px', background: 'rgba(255,255,255,0.03)', borderRadius: '12px',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    border: count > 0 ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid transparent'
                  }}>
                    <div>
                      <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#fff' }}>{step}</div>
                      <div style={{ fontSize: '0.75rem', color: count > 0 ? '#ef4444' : 'var(--text-secondary)' }}>
                        {count} failed files marked
                      </div>
                    </div>
                    {count > 0 && (
                      <button 
                        onClick={() => setExportModal({ show: true, type: 'step', stepName: step })}
                        style={{ padding: '6px 12px', fontSize: '0.75rem', borderRadius: '6px', border: 'none', background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', fontWeight: 700, cursor: 'pointer' }}
                      >
                        Export Inputs
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div style={{ background: '#818cf8', borderRadius: '16px', padding: '1.5rem', color: '#fff' }}>
             <h4 style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Quick Tip</h4>
             <p style={{ fontSize: '0.85rem', opacity: 0.9 }}>
               Mark files as failed in the "Debug Dataset" tab to see them appear here for bulk export and analysis.
             </p>
          </div>
        </div>
      </div>

      {/* Export Modal */}
      {exportModal.show && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
          <div style={{ background: '#1e293b', padding: '2rem', borderRadius: '16px', width: '450px', border: '1px solid rgba(255,255,255,0.1)' }}>
            <h3 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#fff', marginBottom: '1.5rem' }}>
              {exportModal.type === 'accuracy' ? 'Export Accuracy Report' : `Export Inputs for ${exportModal.stepName}`}
            </h3>
            
            <div style={{ marginBottom: '1.5rem' }}>
              <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '8px' }}>Save Path</label>
              <input 
                type="text" 
                value={exportPath} 
                onChange={(e) => setExportPath(e.target.value)}
                style={{ width: '100%', padding: '10px', borderRadius: '8px', background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff' }}
              />
            </div>

            <div style={{ display: 'flex', gap: '1rem', justifyContent: 'flex-end' }}>
              <button 
                onClick={() => setExportModal({ show: false, type: '', stepName: '' })}
                style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer' }}
              >
                Cancel
              </button>
              
              {exportModal.type === 'accuracy' ? (
                <>
                  <button onClick={() => handleExportAccuracy('csv')} disabled={exporting} className="secondary-btn" style={{ padding: '8px 16px' }}>CSV</button>
                  <button onClick={() => handleExportAccuracy('excel')} disabled={exporting} className="primary-btn" style={{ padding: '8px 16px' }}>Excel</button>
                </>
              ) : (
                <button 
                  onClick={handleExportStepInput} 
                  disabled={exporting}
                  className="primary-btn" 
                  style={{ padding: '8px 16px', background: '#ef4444' }}
                >
                  {exporting ? 'Exporting...' : 'Export Failed Map'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
