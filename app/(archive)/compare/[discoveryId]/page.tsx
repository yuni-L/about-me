import { redirect } from 'next/navigation';

export default function ComparePage() {
  // The comparison URL requires a result from the connected sources.
  redirect('/');
}
