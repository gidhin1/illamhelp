package com.illamhelp.api.profiles;

import com.illamhelp.api.common.ApiException;
import com.illamhelp.api.common.ScopedListCursor;
import com.illamhelp.api.config.AppProperties;
import com.illamhelp.api.consent.ConsentService;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProfilesService {
  private static final int REVIEW_PAGE_SIZE = 50;
  private static final Map<String, String> CONTACT_FIELDS = Map.of(
      "email", "email", "phone", "phone", "alternatePhone", "alternate_phone", "fullAddress", "full_address");
  private static final Set<String> CLEARABLE = Set.of("lastName", "city", "area", "email", "phone", "alternatePhone", "fullAddress");
  private final ScopedListCursor cursors;
  private final ProfileRepository profileRepository;
  private final ConsentService consentService;
  private final ProfileContacts contacts;

  public ProfilesService(ProfileRepository profileRepository, ConsentService consentService, AppProperties properties,
      ScopedListCursor cursors) {
    this.cursors = cursors;
    this.profileRepository = profileRepository;
    this.consentService = consentService;
    this.contacts = new ProfileContacts(properties.profilePiiEncryptionKey());
  }

  public ProfileRecord getOwnProfile(String userId) {
    return profile(profileRepository.profileRow(userId), Map.of("email", true, "phone", true, "alternatePhone", true, "fullAddress", true), true);
  }

  public ProfileRecord getProfileForViewer(String username, String viewerUserId) {
    String targetUserId = userIdForUsername(username);
    if (targetUserId == null || profileRepository.blocked(targetUserId, viewerUserId)) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Profile unavailable");
    }
    if (targetUserId.equals(viewerUserId)) {
      return getOwnProfile(targetUserId);
    }
    var row = profileRepository.profileRow(targetUserId);
    var allowed = consentService.allowedFields(viewerUserId, targetUserId,
        List.of("email", "phone", "alternate_phone", "full_address"));
    if (profileRepository.blocked(targetUserId, viewerUserId)) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Profile unavailable");
    }
    // A grant or a replacement can commit while the policy service checks access.
    // Never pair an earlier value with a later authorisation.
    if (!allowed.isEmpty() && row != null && !Objects.equals(row.getEditToken(), profileRepository.editToken(targetUserId))) {
      throw new ApiException(HttpStatus.CONFLICT, "Contact sharing changed. Reload the profile.", "PROFILE_CHANGED");
    }
    return profile(row, Map.of("email", allowed.contains("email"), "phone", allowed.contains("phone"),
        "alternatePhone", allowed.contains("alternate_phone"), "fullAddress", allowed.contains("full_address")), false);
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public DashboardResponse dashboard(String userId) {
    ProfileRecord profile = getOwnProfile(userId);
    ProfileRepository.DashboardMetricsRow counts = profileRepository.dashboardMetrics(userId);
    List<RecentJobRecord> recentJobs = profileRepository.recentJobs(userId).stream()
        .map(this::toRecentJobRecord)
        .toList();
    DashboardMetrics metrics = counts == null
        ? new DashboardMetrics(0, 0, 0, 0, 0, 0)
        : new DashboardMetrics(
            zeroIfNull(counts.getTotalJobs()),
            zeroIfNull(counts.getTotalConnections()),
            zeroIfNull(counts.getPendingConnections()),
            zeroIfNull(counts.getConsentRequests()),
            zeroIfNull(counts.getActiveConsentGrants()),
            zeroIfNull(counts.getTotalMedia()));
    return new DashboardResponse(profile, metrics, recentJobs);
  }

  @Transactional
  public void upsertFromRegistration(String userId, String firstName, String lastName, String email, String phone) {
    profileRepository.updateMaskedContact(userId, email == null || email.isBlank() ? null : maskEmail(email.trim().toLowerCase(Locale.ROOT)),
        phone == null || phone.isBlank() ? null : maskPhone(phone.trim()));
    profileRepository.upsertRegistrationProfile(userId, firstName == null ? "" : firstName.trim(),
        lastName == null || lastName.isBlank() ? null : lastName.trim(),
        contacts.encrypt(userId, "email", email == null ? null : email.trim().toLowerCase(Locale.ROOT)),
        contacts.encrypt(userId, "phone", phone));
  }

  // Only field names cross this boundary. Contact values stay in the editor until confirmation.
  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public SharingPage sharingImpact(String owner, String fields, String cursor) {
    if (fields == null || fields.length() > 64) throw invalidEdit();
    var selected = new TreeSet<String>();
    for (String field : fields.split(",", -1)) {
      if (!CONTACT_FIELDS.containsKey(field) || !selected.add(field)) throw invalidEdit();
    }
    String editToken = profileRepository.editToken(owner);
    if (editToken == null) throw new ApiException(HttpStatus.NOT_FOUND, "Profile not found");
    String scope = reviewScope(owner, editToken, selected);
    var prior = cursors.decodeToken(scope, cursor);
    var expires = prior == null ? cursors.now().plusSeconds(ScopedListCursor.TTL_SECONDS) : prior.expiresAt();
    var rows = profileRepository.sharingRecipients(owner, storedFields(selected),
        prior == null ? null : prior.position().id().toString(), REVIEW_PAGE_SIZE + 1);
    var page = rows.stream().limit(REVIEW_PAGE_SIZE).map(row -> {
      var granted = Arrays.asList(row.getGrantedFields());
      return new SharingRecipient(row.getUsername(),
          selected.stream().filter(field -> granted.contains(CONTACT_FIELDS.get(field))).toList());
    }).toList();
    if (rows.size() > REVIEW_PAGE_SIZE) {
      UUID last = UUID.fromString(rows.get(REVIEW_PAGE_SIZE - 1).getGrantId());
      return new SharingPage(page, cursors.encodeUntil(scope,
          new ScopedListCursor.Position(Instant.EPOCH, last), expires), null, editToken);
    }
    String review = cursors.encodeUntil(scope + "/confirmed",
        new ScopedListCursor.Position(Instant.EPOCH, UUID.fromString(editToken)), expires);
    return new SharingPage(page, null, review, editToken);
  }

  private static String reviewScope(String owner, String editToken, Set<String> fields) {
    return "profile/sharing/" + owner + "/" + editToken + "/" + String.join(",", fields);
  }

  private static String[] storedFields(Set<String> fields) {
    return fields.stream().map(CONTACT_FIELDS::get).toArray(String[]::new);
  }

  private void requireReview(String owner, UpdateProfileRequest body, Set<String> changed) {
    if (changed.isEmpty()) return;
    if (body.sharingToken() != null) {
      try {
        cursors.decode(reviewScope(owner, body.editToken(), changed) + "/confirmed", body.sharingToken());
        return;
      } catch (ApiException stale) {
        // An expired or mismatched review never authorizes a different recipient set.
      }
    } else if (profileRepository.sharingRecipients(owner, storedFields(changed), null, 1).isEmpty()) {
      return;
    }
    throw new ApiException(HttpStatus.CONFLICT,
        "Review who can see your updated contact details before saving.", "SHARING_REVIEW_REQUIRED");
  }

  private static ApiException invalidEdit() {
    return new ApiException(HttpStatus.BAD_REQUEST,
        "Check the fields you want to change or remove.", "INVALID_PROFILE_EDIT");
  }

  private static ApiException staleEdit() {
    return new ApiException(HttpStatus.CONFLICT,
        "Your profile or sharing permissions changed. Reload your profile before saving.", "PROFILE_CHANGED");
  }

  private static String fieldValue(String key, String saved, String replacement, Set<String> clear) {
    if (clear.contains(key)) {
      if (replacement != null) throw invalidEdit();
      return null;
    }
    if (replacement == null) return saved;
    String clean = replacement.strip();
    int min = switch (key) {
      case "firstName" -> 2;
      case "fullAddress" -> 5;
      case "phone", "alternatePhone" -> 8;
      default -> 1;
    };
    if (clean.length() < min || clean.isBlank()) throw invalidEdit();
    return "email".equals(key) ? clean.toLowerCase(Locale.ROOT) : clean;
  }

  @Transactional
  public ProfileRecord updateOwnProfile(String userId, UpdateProfileRequest body) {
    var row = profileRepository.profileRow(userId);
    if (row == null || row.getEditToken() == null) throw new ApiException(HttpStatus.NOT_FOUND, "Profile not found");
    if (!row.getEditToken().equals(body.editToken())) throw staleEdit();
    if (body.serviceCategories() != null) {
      for (String service : body.serviceCategories()) {
        if (service == null || service.isBlank()) throw invalidEdit();
      }
    }
    Set<String> clear = new HashSet<>();
    if (body.clearFields() != null) {
      for (String key : body.clearFields()) {
        if (key == null || !CLEARABLE.contains(key) || !clear.add(key)) throw invalidEdit();
      }
    }
    // Authenticate all existing ciphertext before replacing or clearing any part of the row.
    var changed = new TreeSet<String>();
    var mail = contactEdit(userId, "email", row.getPiiEmailEncrypted(), body.email(), clear, changed);
    var phone = contactEdit(userId, "phone", row.getPiiPhoneEncrypted(), body.phone(), clear, changed);
    var alternate = contactEdit(userId, "alternatePhone", row.getPiiAlternatePhoneEncrypted(), body.alternatePhone(), clear, changed);
    var address = contactEdit(userId, "fullAddress", row.getPiiFullAddressEncrypted(), body.fullAddress(), clear, changed);
    requireReview(userId, body, changed);
    if (profileRepository.updateProfile(userId, body.editToken(),
        fieldValue("firstName", row.getFirstName(), body.firstName(), clear),
        fieldValue("lastName", row.getLastName(), body.lastName(), clear),
        fieldValue("city", row.getCity(), body.city(), clear),
        fieldValue("area", row.getArea(), body.area(), clear),
        body.serviceCategories() == null ? row.getServiceCategories() : body.serviceCategories(),
        mail.ciphertext(), phone.ciphertext(), alternate.ciphertext(), address.ciphertext()) != 1) throw staleEdit();
    if (changed.contains("email") || changed.contains("phone")) {
      profileRepository.updateMaskedContact(userId, mail.value() == null ? null : maskEmail(mail.value()),
          phone.value() == null ? null : maskPhone(phone.value()));
    }
    return getOwnProfile(userId);
  }

  private record ContactEdit(String value, byte[] ciphertext) {}

  private ContactEdit contactEdit(String userId, String field, byte[] encrypted, String replacement, Set<String> clear, Set<String> changed) {
    String previous = contacts.decrypt(userId, field, encrypted);
    String value = fieldValue(field, previous, replacement, clear);
    if (Objects.equals(value, previous)) return new ContactEdit(previous, encrypted);
    changed.add(field);
    return new ContactEdit(value, contacts.encrypt(userId, field, value));
  }

  @Transactional
  public boolean setVerified(String internalUserId, boolean verified) {
    Boolean changed = profileRepository.setUserVerified(internalUserId, verified);
    if (changed == null) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Member not found. Check the member ID and try again.");
    }
    if (changed && !verified && profileRepository.invalidateBookingApprovals(internalUserId) > 0) {
      profileRepository.notifyBookingReview(internalUserId, true);
    }
    return changed;
  }

  void notifyBookingResumption(String userId) {
    profileRepository.notifyBookingReview(userId, false);
  }

  private ProfileRecord profile(ProfileRepository.ProfileRow row, Map<String, Boolean> visibility, boolean owner) {
    if (row == null || row.getFirstName() == null) {
      throw new ApiException(HttpStatus.NOT_FOUND, "Profile not found");
    }
    ProfileContact contact = new ProfileContact(
        visible(visibility, "email") ? contacts.decrypt(row.getUserId(), "email", row.getPiiEmailEncrypted()) : null,
        visible(visibility, "phone") ? contacts.decrypt(row.getUserId(), "phone", row.getPiiPhoneEncrypted()) : null,
        visible(visibility, "alternatePhone") ? contacts.decrypt(row.getUserId(), "alternatePhone", row.getPiiAlternatePhoneEncrypted()) : null,
        visible(visibility, "fullAddress") ? contacts.decrypt(row.getUserId(), "fullAddress", row.getPiiFullAddressEncrypted()) : null,
        row.getEmailMasked(),
        row.getPhoneMasked());
    return new ProfileRecord(
        row.getUsername(),
        row.getFirstName(),
        row.getLastName(),
        row.getDisplayName(),
        row.getCity(),
        row.getArea(),
        row.getServiceCategories(),
        null, // No published reviews tied to completed bookings exist.
        0,
        row.getVerified(),
        contact,
        visibility, owner ? row.getEditToken() : null);
  }

  String userIdForUsername(String username) {
    return profileRepository.findInternalUserIdByUsername(username);
  }

  private boolean visible(Map<String, Boolean> visibility, String field) {
    return Boolean.TRUE.equals(visibility.get(field));
  }

  private String maskEmail(String email) {
    int at = email.indexOf('@');
    if (at <= 1) {
      return "***" + (at >= 0 ? email.substring(at) : "");
    }
    return email.charAt(0) + "***" + email.substring(at);
  }

  private String maskPhone(String phone) {
    String digits = phone.replaceAll("\\D", "");
    if (digits.length() <= 4) {
      return "****";
    }
    return "****" + digits.substring(digits.length() - 4);
  }

  private RecentJobRecord toRecentJobRecord(ProfileRepository.RecentJobRow row) {
    return new RecentJobRecord(
        row.getId(),
        row.getTitle(),
        row.getCategory(),
        row.getStatus(),
        row.getLocationText(),
        row.getCreatedAt());
  }

  private int zeroIfNull(Integer value) {
    return value == null ? 0 : value;
  }

  public record UpdateProfileRequest(
      @Size(min = 2, max = 80) String firstName,
      @Size(max = 80) String lastName,
      @Size(max = 80) String city,
      @Size(max = 80) String area,
      @Size(max = 20) String[] serviceCategories,
      @Email @Size(max = 120) String email,
      @Size(min = 8, max = 20) @Pattern(regexp = "^[+0-9][0-9\\s-]{7,19}$") String phone,
      @Size(min = 8, max = 20) @Pattern(regexp = "^[+0-9][0-9\\s-]{7,19}$") String alternatePhone,
      @Size(min = 5, max = 240) String fullAddress,
      @NotBlank @Size(max = 36) String editToken,
      @Size(max = 7) List<@NotBlank String> clearFields,
      @Size(max = 128) String sharingToken
  ) {
  }

  public record SharingRecipient(String userId, List<String> fields) {}
  public record SharingPage(List<SharingRecipient> items, String nextCursor, String sharingToken, String editToken) {}

  public record ProfileContact(String email, String phone, String alternatePhone, String fullAddress,
      String emailMasked, String phoneMasked) {
  }

  public record ProfileRecord(String userId, String firstName, String lastName, String displayName, String city,
      String area, String[] serviceCategories, Double ratingAverage, Integer ratingCount, Boolean verified,
      ProfileContact contact, Map<String, Boolean> visibility, String editToken) {
  }

  public record DashboardMetrics(int totalJobs, int totalConnections, int pendingConnections, int consentRequests,
      int activeConsentGrants, int totalMedia) {
  }

  public record RecentJobRecord(String id, String title, String category, String status, String locationText,
      String createdAt) {
  }

  public record DashboardResponse(ProfileRecord profile, DashboardMetrics metrics, List<RecentJobRecord> recentJobs) {
  }
}
