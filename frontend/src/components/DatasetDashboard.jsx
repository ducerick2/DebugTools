export default function DatasetDashboard({ datasets, onCreateClick, onDatasetClick, onDelete }) {
  const handleDelete = (e, dsId) => {
    e.stopPropagation(); // Prevent card click
    if (window.confirm('Are you sure you want to delete this dataset? The background process will be stopped.')) {
      onDelete(dsId);
    }
  };

  return (
    <div className="dataset-dashboard">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
        <div>
          <h2 style={{ fontSize: '1.5rem', fontWeight: 700, color: '#fff' }}>Debug Datasets</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>Manage and monitor your information extraction pipelines.</p>
        </div>
      </div>

      <div className="dashboard-grid">
        {datasets.map((ds) => (
          <div 
            key={ds.id} 
            className={`dataset-card ${ds.status === 'processing' ? 'processing' : ''}`}
            onClick={() => onDatasetClick(ds)}
            style={{ position: 'relative' }}
          >
            {/* Delete Button */}
            <button
               onClick={(e) => handleDelete(e, ds.id)}
               className="delete-btn"
               style={{
                 position: 'absolute',
                 top: '12px',
                 right: '12px',
                 width: '24px',
                 height: '24px',
                 borderRadius: '50%',
                 background: 'rgba(239, 68, 68, 0.1)',
                 border: 'none',
                 color: 'rgba(239, 68, 68, 0.7)',
                 display: 'flex',
                 alignItems: 'center',
                 justifyContent: 'center',
                 cursor: 'pointer',
                 transition: 'all 0.2s ease',
                 zIndex: 10,
                 fontSize: '12px',
                 opacity: 0
               }}
               onMouseEnter={(e) => {
                 e.target.style.background = 'rgba(239, 68, 68, 0.8)';
                 e.target.style.color = 'white';
               }}
               onMouseLeave={(e) => {
                 e.target.style.background = 'rgba(239, 68, 68, 0.1)';
                 e.target.style.color = 'rgba(239, 68, 68, 0.7)';
               }}
            >
              ✕
            </button>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', paddingRight: '24px' }}>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--accent-color)' }}>
                {ds.name}
              </h3>
              <div style={{ 
                padding: '4px 8px', borderRadius: '6px', fontSize: '0.65rem', fontWeight: 700,
                background: ds.status === 'processing' ? 'rgba(56, 189, 248, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                color: ds.status === 'processing' ? 'var(--accent-color)' : 'var(--success-color)',
                display: 'flex', alignItems: 'center', gap: '4px', textTransform: 'uppercase'
              }}>
                {ds.status === 'processing' ? (
                  <>
                    <div className="spinner" style={{ width: '10px', height: '10px', borderWidth: '1.5px' }}></div>
                    RUNNING
                  </>
                ) : (
                  <>✓ COMPLETE</>
                )}
              </div>
            </div>

            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.5rem' }}>
              <div style={{ marginBottom: '4px' }}>
                <span style={{ opacity: 0.6 }}>Method:</span> {ds.config?.method}
              </div>
              <div style={{ 
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' 
              }}>
                <span style={{ opacity: 0.6 }}>Data:</span> {ds.config?.file_path}
              </div>
            </div>

            <div style={{ 
              marginTop: 'auto', paddingTop: '1rem', borderTop: '1px solid rgba(255,255,255,0.05)',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center'
            }}>
              <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', opacity: 0.5 }}>
                {new Date(ds.createdAt).toLocaleDateString()}
              </span>
              <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--accent-color)' }}>
                View Details →
              </span>
            </div>
          </div>
        ))}

        {/* Create Dataset Button (Always last) */}
        <div 
          className="dataset-card create-card" 
          onClick={onCreateClick}
          title="Create New Debug Dataset"
        >
          <span>+</span>
          <span style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Create Dataset
          </span>
        </div>
      </div>
    </div>
  )
}
