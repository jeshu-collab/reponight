export async function qualityGate(projectKey) {
  if (!projectKey) return { status: 'NOT_CONFIGURED' };
  const base = process.env.SONAR_REGION === 'US' ? 'https://sonarcloud.us' : 'https://sonarcloud.io';
  const url = new URL('/api/qualitygates/project_status', base);
  url.searchParams.set('projectKey', projectKey);
  const headers = {};
  if (process.env.SONAR_TOKEN) headers.Authorization = 'Bearer ' + process.env.SONAR_TOKEN;
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error('SonarQube request failed (' + response.status + ')');
  const data = await response.json();
  return { status: data.projectStatus?.status ?? 'UNKNOWN', projectKey };
}
