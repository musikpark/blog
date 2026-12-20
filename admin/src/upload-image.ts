export async function uploadImage(file: File): Promise<string> {
  const response = await fetch('/api/images/', { method: 'POST', body: file });
  if (response.status === 401) throw new Error('로그인이 만료됐습니다. 새 탭에서 로그인한 뒤 다시 시도하세요.');
  if (response.status === 413) throw new Error('이미지 크기를 줄여 주세요.');
  const data = await response.json();
  if (!response.ok || !data.src) throw new Error(data.error || '이미지를 저장하지 못했습니다.');
  return data.src;
}
