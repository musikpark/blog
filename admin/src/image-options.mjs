export const maxImageBytes = 10 * 1024 * 1024;
export const maxFiles = 10;
export const formats = {
  jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif', avif: 'avif',
};
export const accept = Object.keys(formats).map(type => 'image/' + type).join(',');
export const uploadName = /^[a-f0-9]{32}\.(jpg|png|webp|gif|avif)$/;
