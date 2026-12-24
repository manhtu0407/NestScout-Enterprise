import { useLocalizedCopy } from '@/lib/preferences-provider';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { StyleProp, TextStyle } from 'react-native';
import { citationKey, citationRefsIn, stripCitationMarkers } from './citation-markers';
import type { CitationResolver } from './citation-resolver';
import { CitedText, type Citation, type CitedSegment } from './citations';
import { KaelStreamingText } from './kael-streaming-text';
import type { ReplyPace } from './kael-streaming-text';
import { SourceBadges } from './source-badges';
import { replySources } from './web-sources';
import { horizonLayout } from '@/theme/layout';

type Props = {
  text: string;
  style: StyleProp<TextStyle>;
  streaming: boolean;
  incomplete?: boolean;
  resolve?: CitationResolver;
  pace?: ReplyPace;
};

export function CitedReply({ text, style, streaming, incomplete, resolve, pace }: Props) {
  const localize = useLocalizedCopy();
  const { body, named, searched } = useMemo(() => replySources(text), [text]);
  const refs = useMemo(() => citationRefsIn(body), [body]);
  const [resolved, setResolved] = useState<ReadonlyMap<string, Citation>>(new Map());
  useEffect(() => {
    if (streaming || resolve === undefined || refs.length === 0) return undefined;
    const controller = new AbortController();
    resolve(refs, controller.signal).then(
      found => { if (!controller.signal.aborted) setResolved(found); },
      () => { if (!controller.signal.aborted) setResolved(new Map()); },
    );
    return () => controller.abort();
  }, [refs, streaming, resolve]);
  const visible = body.includes('kael:') ? stripCitationMarkers(body) : body;
  const segments = useMemo<readonly CitedSegment[]>(() => {
    if (streaming || pace !== undefined) return [];
    const found = refs.flatMap(ref => resolved.get(citationKey(ref)) ?? []).map((citation, index): Citation => ({ ...citation, label: String(index + 1) }));
    return found.flatMap((cite, index) => [{ text: index === 0 ? localize('Tham khảo ', 'Sources ') : ', ' }, { cite }]);
  }, [localize, pace, refs, resolved, streaming]);
  const settled = !streaming && pace === undefined;
  return <View style={styles.root}>
    <KaelStreamingText text={visible} style={style} streaming={streaming} incomplete={incomplete} pace={pace}/>
    {segments.length > 0 && <CitedText segments={segments} quiet/>}
    {settled && named.length > 0 && <SourceBadges sources={named}/>}
    {settled && searched.length > 0 && <SourceBadges sources={searched} note={localize('Nguồn trên web, chưa kiểm chứng', 'Web sources, not verified')}/>}
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: horizonLayout.kaelRichReply.blockGap },
});
