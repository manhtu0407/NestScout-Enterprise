import { ConfirmationGestureScope } from './confirmation-gesture-scope';
import { HorizonRoute as Entry } from './horizon-entry';
import { RequestsRoute as Requests, SectionRoute as Section } from './horizon-sections';

export function HorizonRoute() {
  return <ConfirmationGestureScope><Entry /></ConfirmationGestureScope>;
}

export function RequestsRoute() {
  return <ConfirmationGestureScope><Requests /></ConfirmationGestureScope>;
}

export function SectionRoute() {
  return <ConfirmationGestureScope><Section /></ConfirmationGestureScope>;
}
