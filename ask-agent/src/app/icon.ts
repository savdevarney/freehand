import { Image } from 'react-native';

/** The toolbar icon as a URI the Supernote can load; resolved once, used for every button. */
export const iconUri = (): string => Image.resolveAssetSource(require('../../assets/icon.png')).uri;
