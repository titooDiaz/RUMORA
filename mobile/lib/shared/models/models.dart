class RumoraLocation {
  final String id;
  final String? parentId;
  final String type;
  final String name;
  final String slug;
  final double? approxLat;
  final double? approxLng;

  const RumoraLocation({
    required this.id,
    this.parentId,
    required this.type,
    required this.name,
    required this.slug,
    this.approxLat,
    this.approxLng,
  });

  factory RumoraLocation.fromJson(Map<String, dynamic> j) => RumoraLocation(
        id: j['id'] as String,
        parentId: j['parent_id'] as String?,
        type: j['type'] as String? ?? 'barrio',
        name: j['name'] as String? ?? '',
        slug: j['slug'] as String? ?? '',
        approxLat: (j['approx_lat'] as num?)?.toDouble(),
        approxLng: (j['approx_lng'] as num?)?.toDouble(),
      );
}

class RumoraUser {
  final String id;
  final String username;
  final String displayName;
  final String? pseudonym;
  final String? email;
  final String? avatarUrl;
  final String bio;
  final String? municipalityId;
  final String? municipalityName;
  final String? barrioId;
  final String? barrioName;
  final String? universityId;
  final String? universityName;
  final String profileVisibility;
  final bool onboardingCompleted;
  final List<String> adminRoles;
  final bool isAdmin;

  const RumoraUser({
    required this.id,
    required this.username,
    required this.displayName,
    this.pseudonym,
    this.email,
    this.avatarUrl,
    this.bio = '',
    this.municipalityId,
    this.municipalityName,
    this.barrioId,
    this.barrioName,
    this.universityId,
    this.universityName,
    this.profileVisibility = 'public',
    this.onboardingCompleted = false,
    this.adminRoles = const [],
    this.isAdmin = false,
  });

  factory RumoraUser.fromJson(Map<String, dynamic> j) {
    final roles = (j['adminRoles'] as List<dynamic>? ?? const []).map((e) => e.toString()).toList();
    return RumoraUser(
      id: j['id'] as String? ?? '',
      username: j['username'] as String? ?? '',
      displayName: j['display_name'] as String? ?? j['username'] as String? ?? 'Usuario',
      pseudonym: j['pseudonym'] as String?,
      email: j['email'] as String?,
      avatarUrl: j['avatar_url'] as String?,
      bio: j['bio'] as String? ?? '',
      municipalityId: j['municipality_id'] as String?,
      municipalityName: j['municipality_name'] as String?,
      barrioId: j['barrio_id'] as String?,
      barrioName: j['barrio_name'] as String?,
      universityId: j['university_id'] as String?,
      universityName: j['university_name'] as String?,
      profileVisibility: j['profile_visibility'] as String? ?? 'public',
      onboardingCompleted: j['onboarding_completed'] == 1 || j['onboarding_completed'] == true,
      adminRoles: roles,
      isAdmin: j['isAdmin'] == true || roles.isNotEmpty,
    );
  }
}

class PublicAuthor {
  final String identityMode;
  final String displayName;
  final String? username;
  final String? avatarUrl;
  final String? authorId;
  final bool isAnonymous;

  const PublicAuthor({
    required this.identityMode,
    required this.displayName,
    this.username,
    this.avatarUrl,
    this.authorId,
    required this.isAnonymous,
  });

  factory PublicAuthor.fromJson(Map<String, dynamic> j) => PublicAuthor(
        identityMode: j['identityMode'] as String? ?? 'public',
        displayName: j['displayName'] as String? ?? 'Anónimo',
        username: j['username'] as String?,
        avatarUrl: j['avatarUrl'] as String?,
        authorId: j['authorId'] as String?,
        isAnonymous: j['isAnonymous'] == true,
      );
}

class PollOptionModel {
  final String id;
  final String label;
  final int voteCount;
  final int percentage;

  const PollOptionModel({
    required this.id,
    required this.label,
    required this.voteCount,
    required this.percentage,
  });

  factory PollOptionModel.fromJson(Map<String, dynamic> j) => PollOptionModel(
        id: j['id'] as String,
        label: j['label'] as String? ?? '',
        voteCount: (j['voteCount'] as num?)?.toInt() ?? 0,
        percentage: (j['percentage'] as num?)?.toInt() ?? 0,
      );
}

class PollModel {
  final String id;
  final String question;
  final bool allowVoteChange;
  final bool isClosed;
  final int totalVotes;
  final String? myVoteOptionId;
  final List<PollOptionModel> options;

  const PollModel({
    required this.id,
    required this.question,
    required this.allowVoteChange,
    required this.isClosed,
    required this.totalVotes,
    this.myVoteOptionId,
    required this.options,
  });

  factory PollModel.fromJson(Map<String, dynamic> j) => PollModel(
        id: j['id'] as String,
        question: j['question'] as String? ?? '',
        allowVoteChange: j['allowVoteChange'] == true,
        isClosed: j['isClosed'] == true,
        totalVotes: (j['totalVotes'] as num?)?.toInt() ?? 0,
        myVoteOptionId: j['myVoteOptionId'] as String?,
        options: (j['options'] as List<dynamic>? ?? const [])
            .map((e) => PollOptionModel.fromJson(e as Map<String, dynamic>))
            .toList(),
      );
}

class RumoraPost {
  final String id;
  final String postType;
  final String? title;
  final String content;
  final PublicAuthor author;
  final bool isMine;
  final String? communityId;
  final String? communityName;
  final String? municipalityName;
  final String? barrioName;
  final String? universityName;
  final int reactionCount;
  final int upvoteCount;
  final int commentCount;
  final String? myReaction;
  final List<String> tags;
  final List<String> mediaUrls;
  final PollModel? poll;
  final String createdAt;
  final String? recommendationReason;

  const RumoraPost({
    required this.id,
    required this.postType,
    this.title,
    required this.content,
    required this.author,
    required this.isMine,
    this.communityId,
    this.communityName,
    this.municipalityName,
    this.barrioName,
    this.universityName,
    required this.reactionCount,
    required this.upvoteCount,
    required this.commentCount,
    this.myReaction,
    required this.tags,
    required this.mediaUrls,
    this.poll,
    required this.createdAt,
    this.recommendationReason,
  });

  factory RumoraPost.fromJson(Map<String, dynamic> j, {String? recommendationReason}) {
    final comm = j['community'] as Map<String, dynamic>?;
    final loc = j['location'] as Map<String, dynamic>?;
    return RumoraPost(
      id: j['id'] as String,
      postType: j['postType'] as String? ?? 'opinion',
      title: j['title'] as String?,
      content: j['content'] as String? ?? '',
      author: PublicAuthor.fromJson(j['author'] as Map<String, dynamic>? ?? const {}),
      isMine: j['isMine'] == true,
      communityId: comm?['id'] as String?,
      communityName: comm?['name'] as String?,
      municipalityName: loc?['municipalityName'] as String?,
      barrioName: loc?['barrioName'] as String?,
      universityName: loc?['universityName'] as String?,
      reactionCount: (j['reactionCount'] as num?)?.toInt() ?? 0,
      upvoteCount: (j['upvoteCount'] as num?)?.toInt() ?? 0,
      commentCount: (j['commentCount'] as num?)?.toInt() ?? 0,
      myReaction: j['myReaction'] as String?,
      tags: (j['tags'] as List<dynamic>? ?? const [])
          .map((t) => (t as Map<String, dynamic>)['name'] as String? ?? '')
          .where((s) => s.isNotEmpty)
          .toList(),
      mediaUrls: (j['media'] as List<dynamic>? ?? const [])
          .map((m) => (m as Map<String, dynamic>)['url'] as String? ?? '')
          .where((s) => s.isNotEmpty)
          .toList(),
      poll: j['poll'] != null ? PollModel.fromJson(j['poll'] as Map<String, dynamic>) : null,
      createdAt: j['createdAt'] as String? ?? '',
      recommendationReason: recommendationReason,
    );
  }
}

class SponsoredAd {
  final String id;
  final String label;
  final String title;
  final String body;
  final String? imageUrl;
  final String ctaLabel;
  final String targetUrl;
  final String businessName;
  final String businessCategory;

  const SponsoredAd({
    required this.id,
    required this.label,
    required this.title,
    required this.body,
    this.imageUrl,
    required this.ctaLabel,
    required this.targetUrl,
    required this.businessName,
    required this.businessCategory,
  });

  factory SponsoredAd.fromJson(Map<String, dynamic> j) {
    final adv = j['advertiser'] as Map<String, dynamic>? ?? const {};
    return SponsoredAd(
      id: j['id'] as String,
      label: j['label'] as String? ?? 'Publicidad local',
      title: j['title'] as String? ?? '',
      body: j['body'] as String? ?? '',
      imageUrl: j['imageUrl'] as String?,
      ctaLabel: j['ctaLabel'] as String? ?? 'Ver más',
      targetUrl: j['targetUrl'] as String? ?? '',
      businessName: adv['businessName'] as String? ?? 'Negocio local',
      businessCategory: adv['category'] as String? ?? 'commerce',
    );
  }
}

class FeedItem {
  final String itemType; // 'post' | 'ad'
  final RumoraPost? post;
  final SponsoredAd? ad;

  const FeedItem({required this.itemType, this.post, this.ad});

  factory FeedItem.fromJson(Map<String, dynamic> j) {
    final type = j['itemType'] as String? ?? 'post';
    if (type == 'ad') {
      return FeedItem(
        itemType: 'ad',
        ad: SponsoredAd.fromJson(j['ad'] as Map<String, dynamic>),
      );
    }
    return FeedItem(
      itemType: 'post',
      post: RumoraPost.fromJson(
        j['post'] as Map<String, dynamic>,
        recommendationReason: j['recommendationReason'] as String?,
      ),
    );
  }
}

class RumoraCommunity {
  final String id;
  final String slug;
  final String name;
  final String description;
  final String category;
  final String visibility;
  final String membershipMode;
  final int memberCount;
  final int postCount;
  final List<String> rules;
  final String? municipalityName;
  final String? universityName;
  final String? myRole;
  final String? myMembershipStatus;
  final bool canAccessContent;
  final bool isAbandoned;

  const RumoraCommunity({
    required this.id,
    required this.slug,
    required this.name,
    required this.description,
    required this.category,
    required this.visibility,
    required this.membershipMode,
    required this.memberCount,
    required this.postCount,
    required this.rules,
    this.municipalityName,
    this.universityName,
    this.myRole,
    this.myMembershipStatus,
    this.canAccessContent = true,
    this.isAbandoned = false,
  });

  factory RumoraCommunity.fromJson(Map<String, dynamic> j) => RumoraCommunity(
        id: j['id'] as String,
        slug: j['slug'] as String? ?? '',
        name: j['name'] as String? ?? '',
        description: j['description'] as String? ?? '',
        category: j['category'] as String? ?? 'general',
        visibility: j['visibility'] as String? ?? 'public',
        membershipMode: j['membership_mode'] as String? ?? 'open',
        memberCount: (j['member_count'] as num?)?.toInt() ?? 0,
        postCount: (j['post_count'] as num?)?.toInt() ?? 0,
        rules: (j['rules'] as List<dynamic>? ?? const []).map((e) => e.toString()).toList(),
        municipalityName: j['municipality_name'] as String?,
        universityName: j['university_name'] as String?,
        myRole: (j['myRole'] ?? j['my_role']) as String?,
        myMembershipStatus: (j['myMembershipStatus'] ?? j['my_membership_status']) as String?,
        canAccessContent: j['canAccessContent'] != false,
        isAbandoned: j['isAbandoned'] == true || j['is_abandoned'] == 1,
      );
}

class RumoraComment {
  final String id;
  final String postId;
  final String? parentCommentId;
  final String content;
  final PublicAuthor author;
  final bool isMine;
  final int reactionCount;
  final String createdAt;

  const RumoraComment({
    required this.id,
    required this.postId,
    this.parentCommentId,
    required this.content,
    required this.author,
    required this.isMine,
    required this.reactionCount,
    required this.createdAt,
  });

  factory RumoraComment.fromJson(Map<String, dynamic> j) => RumoraComment(
        id: j['id'] as String,
        postId: j['postId'] as String? ?? '',
        parentCommentId: j['parentCommentId'] as String?,
        content: j['content'] as String? ?? '',
        author: PublicAuthor.fromJson(j['author'] as Map<String, dynamic>? ?? const {}),
        isMine: j['isMine'] == true,
        reactionCount: (j['reactionCount'] as num?)?.toInt() ?? 0,
        createdAt: j['createdAt'] as String? ?? '',
      );
}
