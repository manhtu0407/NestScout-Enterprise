import { ConfirmationGestureScope } from './confirmation-gesture-scope';
import { HorizonRoute as Entry } from './horizon-entry';
import { RequestsRoute as Requests, SectionRoute as Section } from './horizon-sections';
import { CommunityRoute as Community } from './community-route';
import { MeRoute as Me } from './me-route';

export function HorizonRoute() {
  return <ConfirmationGestureScope><Entry /></ConfirmationGestureScope>;
}

export function RequestsRoute() {
  return <ConfirmationGestureScope><Requests /></ConfirmationGestureScope>;
}

export function SectionRoute() {
  return <ConfirmationGestureScope><Section /></ConfirmationGestureScope>;
}

export function CommunityRoute() {
  return <ConfirmationGestureScope ownsSwipe><Community /></ConfirmationGestureScope>;
}

export function MeRoute() {
  return <ConfirmationGestureScope ownsSwipe><Me /></ConfirmationGestureScope>;
}
