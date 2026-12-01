import { Link as RouterLink } from "react-router";

export default function Link({ href, ...rest }) {
  return <RouterLink to={href} viewTransition {...rest} />;
}
