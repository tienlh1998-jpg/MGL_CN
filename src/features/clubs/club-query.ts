import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import {
  clubService,
  type ClubFilters,
  type ClubProposalInput,
} from '@/features/clubs/club-service'
import type { ClubItem } from '@/features/clubs/club-types'

export const clubKeys = {
  all: ['clubs'] as const,
  list: (filters: ClubFilters) => ['clubs', 'list', filters] as const,
  detail: (id: string) => ['clubs', 'detail', id] as const,
  details: (id: string) => ['clubs', 'details', id] as const,
  colleagueSuggestions: ['clubs', 'colleague-suggestions'] as const,
}

export function useClubs(filters: ClubFilters) {
  return useQuery({
    queryKey: clubKeys.list(filters),
    queryFn: () => clubService.getClubs(filters),
  })
}

export function useClub(id: string | undefined) {
  return useQuery({
    queryKey: clubKeys.detail(id ?? ''),
    queryFn: () => clubService.getClub(id ?? ''),
    enabled: Boolean(id),
  })
}

export function useClubColleagueSuggestions() {
  return useQuery({
    queryKey: clubKeys.colleagueSuggestions,
    queryFn: () => clubService.getColleagueSuggestions(),
    staleTime: 5 * 60_000,
  })
}

export function useClubDetails(id: string | undefined) {
  return useQuery({
    queryKey: clubKeys.details(id ?? ''),
    queryFn: () => clubService.getClubDetails(id ?? ''),
    enabled: Boolean(id),
  })
}

function useClubMembershipMutation<TInput>(mutationFn: (input: TInput) => Promise<ClubItem>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: (club) => {
      queryClient.setQueryData(clubKeys.detail(club.id), club)
      void queryClient.invalidateQueries({ queryKey: clubKeys.all })
      void queryClient.invalidateQueries({ queryKey: clubKeys.details(club.id) })
    },
  })
}

export function useJoinClub() {
  return useClubMembershipMutation((input: { id: string; note?: string }) =>
    clubService.requestJoin(input.id, input.note),
  )
}

export function useCancelClubJoinRequest() {
  return useClubMembershipMutation((id: string) => clubService.cancelJoinRequest(id))
}

export function useLeaveClub() {
  return useClubMembershipMutation((id: string) => clubService.leaveClub(id))
}

export function useSubmitClubProposal() {
  return useMutation({
    mutationFn: (input: ClubProposalInput) => clubService.submitProposal(input),
  })
}
