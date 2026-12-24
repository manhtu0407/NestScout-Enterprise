import { useEffect, useState } from 'react';
import { Image, Platform, type ImageProps, type ImageSourcePropType } from 'react-native';

type ProtectedSource = Readonly<{ uri: string; headers: Readonly<Record<string, string>> }>;

export async function openWebImage(source: ProtectedSource, signal: AbortSignal): Promise<string | null> {
  const response = await fetch(source.uri, { headers: source.headers, signal });
  if (!response.ok) throw new Error('image unavailable');
  const blob = await response.blob();
  return signal.aborted ? null : URL.createObjectURL(blob);
}

function protectedSource(source: ImageSourcePropType): ProtectedSource | null {
  if (Platform.OS !== 'web' || typeof source !== 'object' || !('uri' in source) || !source.uri || !source.headers) return null;
  return { uri: source.uri, headers: source.headers };
}

type Props = Omit<ImageProps, 'source' | 'onError'> & { source: ImageSourcePropType; onUnavailable: () => void };

export function StoredImage({ source, onUnavailable, ...props }: Props) {
  const secured = protectedSource(source);
  return secured === null ? <Image {...props} source={source} onError={onUnavailable} /> : <WebImage {...props} key={secured.uri} secured={secured} onUnavailable={onUnavailable} />;
}

function WebImage({ secured, onUnavailable, ...props }: Omit<Props, 'source'> & { secured: ProtectedSource }) {
  const [opened, setOpened] = useState<string | null>(null);
  const [wanted] = useState(secured);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    void openWebImage(wanted, controller.signal).then(url => {
      objectUrl = url;
      if (url !== null) setOpened(url);
    }, () => { if (!controller.signal.aborted) onUnavailable(); });
    return () => {
      controller.abort();
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [onUnavailable, wanted]);
  return <Image {...props} source={opened === null ? undefined : { uri: opened }} onError={onUnavailable} />;
}
