import type {
  AccountTypeLabel,
  PrivacySettings,
  PublicProfileView,
  UserProfile,
} from './types';

export function getDefaultPrivacySettings(
  userId: string,
  accountTypeLabel: AccountTypeLabel
): PrivacySettings {
  const isMinorOrStudent = accountTypeLabel === 'child' || accountTypeLabel === 'student';
  return {
    userId,
    profilePhotoVisibility: isMinorOrStudent ? 'friends' : 'everyone',
    biographyVisibility: isMinorOrStudent ? 'friends' : 'everyone',
    friendsListVisibility: isMinorOrStudent ? 'only_me' : 'friends',
    accountTypeVisibility: isMinorOrStudent ? 'friends' : 'everyone',
    onlineStatusVisibility: isMinorOrStudent ? 'friends' : 'everyone',
    lastSeenVisibility: isMinorOrStudent ? 'nobody' : 'friends',
    discoverability: accountTypeLabel === 'child' ? 'hidden' : 'discoverable',
    friendRequestPolicy: accountTypeLabel === 'child' ? 'nobody' : isMinorOrStudent ? 'friends_of_friends' : 'everyone',
  };
}

export interface ViewerRelationship {
  isSelf: boolean;
  isAdmin: boolean;
  isFriend: boolean;
  isFriendOfFriend: boolean;
  isBlocked: boolean;
}

export function resolvePublicProfileView(
  target: UserProfile,
  settings: PrivacySettings,
  friendsCount: number,
  rel: ViewerRelationship
): PublicProfileView {
  if (rel.isBlocked && !rel.isSelf && !rel.isAdmin) {
    return {
      id: target.id,
      fullName: target.fullName,
      avatarUrl: null,
      bio: null,
      accountTypeLabel: null,
      role: target.role,
      isOnline: null,
      lastSeenAt: null,
      friendsCount: null,
      joinedAt: target.createdAt,
      canSendFriendRequest: false,
      isBlocked: true,
    };
  }

  const canSeeScope = (scope: 'everyone' | 'friends' | 'only_me' | 'nobody'): boolean => {
    if (rel.isSelf || rel.isAdmin) return true;
    if (scope === 'everyone') return true;
    if (scope === 'friends') return rel.isFriend;
    return false;
  };

  let canSendFriendRequest = false;
  if (!rel.isSelf && !rel.isFriend && !rel.isBlocked) {
    if (settings.friendRequestPolicy === 'everyone') canSendFriendRequest = true;
    else if (settings.friendRequestPolicy === 'friends_of_friends') {
      canSendFriendRequest = rel.isFriendOfFriend;
    }
  }

  return {
    id: target.id,
    fullName: target.fullName,
    avatarUrl: canSeeScope(settings.profilePhotoVisibility) ? target.avatarUrl : null,
    bio: canSeeScope(settings.biographyVisibility) ? target.bio : null,
    accountTypeLabel: canSeeScope(settings.accountTypeVisibility) ? target.accountTypeLabel : null,
    role: target.role,
    isOnline: canSeeScope(settings.onlineStatusVisibility) ? target.isOnline : null,
    lastSeenAt: canSeeScope(settings.lastSeenVisibility) ? target.lastSeenAt : null,
    friendsCount: canSeeScope(settings.friendsListVisibility) ? friendsCount : null,
    joinedAt: target.createdAt,
    canSendFriendRequest,
    isBlocked: false,
  };
}
