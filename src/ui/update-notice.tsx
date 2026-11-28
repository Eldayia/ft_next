import React, {useEffect, useState} from 'react';

interface UpdateInfo {
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  available: boolean;
  cachedUntil: number;
}

export function UpdateNotice() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    fetch('/api/updates', {signal: controller.signal})
      .then(r => {
        if (!r.ok) throw new Error('Update check failed');
        return r.json();
      })
      .then((data: UpdateInfo) => { if (active && data && typeof data.available === 'boolean') setInfo(data); })
      .catch(() => {});
    return () => { active = false; controller.abort(); };
  }, []);

  if (!info || !info.available) return null;

  return (
    <div className="update-notice">
      <div className="update-content">
        <p className="update-text">Nouvelle version disponible : <span className="update-version">{info.latestVersion}</span></p>
        <a
          className="update-link"
          href={info.releaseUrl}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
          onClick={(e) => e.stopPropagation()}
        >
          Télécharger →
        </a>
      </div>
    </div>
  );
}
